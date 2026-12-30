import { ast, typescript } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import type { MethodCall } from "./builder-chain";
import { ConditionReader } from "./condition-reader";
import {
  type BuilderCall,
  type Entity,
  EVERY_COLUMN,
  PLACEHOLDER,
  type QueryBuilderRuntime,
} from "./query-builder-runtime";

type ArgumentUse = "sql" | "parameters" | "value";

const SORT_ORDER = /^(ASC|DESC|NULLS FIRST|NULLS LAST)$/;

/** The types of a built package are next to its code. */
const DECLARATION_FILE = /\.d\.([cm]?)ts$/;

/** TypeORM leaves `:id` in the SQL when it has no value, and `::int` and `'10:30'` are something else. */
const UNSET_PARAMETER = /(?<!:):(\.{3})?[a-z_]/i;

/** The position of the argument that TypeORM sends as a value. */
const VALUE_ARGUMENTS: Record<string, number> = {
  setParameter: 1,
  whereInIds: 0,
  andWhereInIds: 0,
  orWhereInIds: 0,
};

const ROW_METHODS = ["values", "set", "update"];

/** A page of raw rows needs two queries, of which the first reads only ids. */
const PAGE_METHODS = ["take", "skip"];

/** The classes whose builder reads the entity that the chain names. */
const GENERAL_OWNERS = ["EntityManager", "DataSource"];

/** The classes whose builder reads their own entity. */
const ENTITY_OWNERS = ["Repository", "BaseEntity"];

/** Reads a chain such as `repository.createQueryBuilder("m").where(…).getMany()` and has TypeORM build it. */
export class QueryBuilderReader {
  private readonly symbols: ast.TypeScriptSymbolResolver;
  private readonly conditions: ConditionReader;

  constructor(
    private readonly checker: ts.TypeChecker,
    private readonly runtime: QueryBuilderRuntime,
  ) {
    this.symbols = new ast.TypeScriptSymbolResolver(checker);
    this.conditions = new ConditionReader(this.symbols, runtime, (chain) => this.readCalls(chain));
  }

  readSql(chain: MethodCall[]): string | undefined {
    const owner = this.findOwner(chain[0]);
    const isRawPage = chain.at(-1)?.name.text === "getRawAndEntities";
    const calls = this.readCalls(
      chain.filter(({ name }) => !(isRawPage && PAGE_METHODS.includes(name.text))),
    );

    return owner && calls && this.runtime.buildSql(owner.entity, calls);
  }

  /** Reads a condition function that is added to a query from elsewhere, as a query with only that condition. */
  readCondition({ receiver, args }: MethodCall): string | undefined {
    const [argument] = args;
    const condition = argument && this.conditions.read(argument);

    if (condition === undefined) {
      return undefined;
    }

    const builder = this.checker.getNonNullableType(this.checker.getTypeAtLocation(receiver));
    const isSelect =
      this.symbols.findExportName(builder.getSymbol(), "typeorm") === "SelectQueryBuilder";
    const type = isSelect && this.checker.getTypeArguments(builder as ts.TypeReference).at(0);
    const entity = type ? this.findEntity(type) : undefined;

    const sql =
      entity &&
      this.runtime.buildSql(entity, [
        { name: "createQueryBuilder", args: ["entity"] },
        { name: "select", args: ["1"] },
        { name: "where", args: [condition] },
        { name: "getRawMany", args: [] },
      ]);

    return sql === undefined || UNSET_PARAMETER.test(sql) ? undefined : sql;
  }

  private readCalls(chain: MethodCall[]): BuilderCall[] | undefined {
    const calls = chain.map((call) => this.readCall(call));
    return calls.every((call) => call !== undefined) ? calls : undefined;
  }

  private findOwner({ node, receiver, name }: MethodCall): { entity?: Entity } | undefined {
    const owner = this.symbols.getSymbol(name)?.valueDeclaration?.parent;
    const ownerName = owner && typescript.isClassDeclaration(owner) ? owner.name?.text : undefined;

    if (ownerName === undefined || !ENTITY_OWNERS.includes(ownerName)) {
      return ownerName && GENERAL_OWNERS.includes(ownerName) ? {} : undefined;
    }

    const schema = this.findSchemaArgument(receiver);

    if (schema) {
      const entity = this.findNamedSchema(schema);
      return entity && { entity };
    }

    const builder = this.checker.getNonNullableType(this.checker.getTypeAtLocation(node));
    const type = this.checker.getTypeArguments(builder as ts.TypeReference).at(0);
    const entity = type && this.findEntity(type);
    return entity && { entity };
  }

  /** Returns the schema in `getRepository(MemberSchema)`, also when a variable or a field holds the repository. */
  private findSchemaArgument(node: ts.Expression): ts.Node | undefined {
    const repository = this.symbols.unwrap(node);
    const name = typescript.isPropertyAccessExpression(repository) ? repository.name : repository;
    const symbol = this.symbols.resolveAliasedSymbol(this.symbols.getSymbol(name));
    const declaration = symbol?.valueDeclaration;

    const isHeld =
      declaration &&
      (typescript.isVariableDeclaration(declaration) ||
        typescript.isPropertyDeclaration(declaration));

    return this.findSchemaInCalls((isHeld && declaration.initializer) || repository);
  }

  /** Reads `getRepository(MemberSchema)`, or a call on it such as `.extend({})`. */
  private findSchemaInCalls(node: ts.Node): ts.Node | undefined {
    const call = this.symbols.unwrap(node);

    if (!typescript.isCallExpression(call)) {
      return undefined;
    }

    const [argument] = call.arguments;

    if (argument && this.getSchemaType(this.checker.getTypeAtLocation(argument))) {
      return this.symbols.unwrap(argument);
    }

    return typescript.isPropertyAccessExpression(call.expression)
      ? this.findSchemaInCalls(call.expression.expression)
      : undefined;
  }

  private findEntity(type: ts.Type): Entity | undefined {
    return this.findClass(type) ?? this.findSchema(type);
  }

  private findClass(type: ts.Type): Entity | undefined {
    const symbol = type.getSymbol();
    const declaration = symbol?.valueDeclaration;

    if (
      declaration === undefined ||
      !typescript.isClassDeclaration(declaration) ||
      this.symbols.isSymbolImportedFrom(symbol, "typeorm")
    ) {
      return undefined;
    }

    const entityType = this.checker.getTypeAtLocation(declaration);
    const [exported] = this.listExports(declaration.getSourceFile()).filter((each) => {
      return this.checker.getDeclaredTypeOfSymbol(each) === entityType;
    });

    return exported && this.loadEntity(declaration.getSourceFile(), exported);
  }

  /** Finds the only schema of the type in the file that declares the type. */
  private findSchema(type: ts.Type): Entity | undefined {
    const file = (type.aliasSymbol ?? type.getSymbol())?.declarations?.at(0)?.getSourceFile();
    const exports = file ? this.listExports(file) : [];
    const schemas = exports.filter((each) => {
      return this.getSchemaType(this.checker.getTypeOfSymbol(each)) === type;
    });

    const distinct = new Set(schemas.map((each) => this.symbols.resolveAliasedSymbol(each)));
    return file && distinct.size === 1 ? this.loadEntity(file, schemas[0]) : undefined;
  }

  /** Finds the schema that the expression names, which can be another one than its type has. */
  private findNamedSchema(node: ts.Node): Entity | undefined {
    const symbol = this.symbols.resolveAliasedSymbol(this.symbols.getSymbol(node));
    const file = symbol?.declarations?.at(0)?.getSourceFile();
    const exported =
      file &&
      this.listExports(file).find((each) => this.symbols.resolveAliasedSymbol(each) === symbol);

    return exported && this.loadEntity(file, exported);
  }

  /** Returns `Member` for an `EntitySchema<Member>`. */
  private getSchemaType(type: ts.Type): ts.Type | undefined {
    const isSchema = this.symbols.findExportName(type.getSymbol(), "typeorm") === "EntitySchema";
    return isSchema ? this.checker.getTypeArguments(type as ts.TypeReference).at(0) : undefined;
  }

  private listExports(file: ts.SourceFile): ts.Symbol[] {
    const module = this.checker.getSymbolAtLocation(file);
    return module ? this.checker.getExportsOfModule(module) : [];
  }

  private loadEntity(file: ts.SourceFile, exported: ts.Symbol): Entity | undefined {
    return this.runtime.findEntity(file.fileName.replace(DECLARATION_FILE, ".$1js"), exported.name);
  }

  private readCall({ name, args }: MethodCall): BuilderCall | undefined {
    const values = args.map((arg, index) => {
      if (ROW_METHODS.includes(name.text) && index === args.length - 1 && !this.isTarget(arg)) {
        return this.readRow(arg);
      }

      const use = index === 0 && name.text !== "setParameters" ? "sql" : "parameters";
      return this.readArgument(arg, index === VALUE_ARGUMENTS[name.text] ? "value" : use);
    });

    const isUnknown = name.text === "setFindOptions" || values.includes(ast.UNRESOLVED);
    return isUnknown ? undefined : { name: name.text, args: values };
  }

  /** Returns whether the argument is an entity or the name of a table, and not a row. */
  private isTarget(node: ts.Expression): boolean {
    const type = this.checker.getTypeAtLocation(node);
    const isName = (type.flags & typescript.TypeFlags.StringLike) !== 0;
    const isEntity = type.getConstructSignatures().length > 0 || this.getSchemaType(type);
    return isName || Boolean(isEntity);
  }

  private readRow(node: ts.Expression): unknown {
    const argument = this.symbols.unwrap(node);
    const rows = typescript.isArrayLiteralExpression(argument) ? argument.elements : [argument];
    const isWritten = rows.every((row) => {
      return typescript.isObjectLiteralExpression(this.symbols.unwrap(row));
    });

    const row = isWritten ? this.readArgument(node, "sql") : ast.UNRESOLVED;
    return row === ast.UNRESOLVED ? EVERY_COLUMN : row;
  }

  private readArgument(node: ts.Expression, use: ArgumentUse): unknown {
    const argument = this.symbols.unwrap(node);
    const known = this.symbols.getStaticValue(argument);

    const isLiteral =
      typescript.isObjectLiteralExpression(argument) ||
      typescript.isArrayLiteralExpression(argument);

    if (known !== ast.UNRESOLVED && (isLiteral || !(known instanceof Object))) {
      return known;
    }

    if (typescript.isObjectLiteralExpression(argument)) {
      const hasEveryName = argument.properties
        .filter(typescript.isSpreadAssignment)
        .every((each) => {
          return this.hasEveryName(this.checker.getTypeAtLocation(each.expression));
        });

      return hasEveryName
        ? this.readProperties(this.checker.getTypeAtLocation(argument), use)
        : ast.UNRESOLVED;
    }

    if (typescript.isArrayLiteralExpression(argument)) {
      return this.readList(argument.elements, use);
    }

    const name =
      typescript.isCallExpression(argument) &&
      typescript.isIdentifier(argument.expression) &&
      this.symbols.findExportName(this.symbols.getSymbol(argument.expression), "typeorm");

    if (name) {
      const args = this.readList(argument.arguments, name === "Raw" ? "sql" : "value");
      return args === ast.UNRESOLVED ? args : this.runtime.callFunction(name, args);
    }

    const condition = this.conditions.read(argument);

    if (condition) {
      return condition;
    }

    const type = this.checker.getTypeAtLocation(argument);

    if (this.getSchemaType(type)) {
      return this.findNamedSchema(argument) ?? ast.UNRESOLVED;
    }

    return this.readType(type, use);
  }

  private readList(
    nodes: readonly ts.Expression[],
    use: ArgumentUse,
  ): unknown[] | typeof ast.UNRESOLVED {
    if (nodes.some(typescript.isSpreadElement)) {
      return use === "value" ? [PLACEHOLDER] : ast.UNRESOLVED;
    }

    const items = nodes.map((node) => this.readArgument(node, use));
    return items.includes(ast.UNRESOLVED) ? ast.UNRESOLVED : items;
  }

  /** Returns a value that the expression can have when the code runs, or `UNRESOLVED` when its value is SQL. */
  private readType(type: ts.Type, use: ArgumentUse): unknown {
    const nonNullable = this.checker.getNonNullableType(type);
    const types = nonNullable.isUnion() ? nonNullable.types : [nonNullable];
    const [first] = types;

    if (first.isNumberLiteral()) {
      return first.value;
    }

    if (first.isStringLiteral()) {
      const isKnown = !type.isUnion() || use === "value" || SORT_ORDER.test(first.value);
      return isKnown ? first.value : ast.UNRESOLVED;
    }

    if (first.getConstructSignatures().length > 0) {
      return this.findEntity(first) ?? ast.UNRESOLVED;
    }

    if (first.getSymbol()?.name === "QueryRunner") {
      return undefined;
    }

    const isUnknownSql =
      types.some((each) => each.getCallSignatures().length > 0) ||
      this.symbols.isSymbolImportedFrom(first.getSymbol(), "typeorm");

    if (isUnknownSql) {
      return ast.UNRESOLVED;
    }

    if (use === "value") {
      const isList = types.some((each) => {
        return this.checker.isArrayType(each) || this.checker.isTupleType(each);
      });

      return isList ? [PLACEHOLDER] : PLACEHOLDER;
    }

    if (first.flags & typescript.TypeFlags.NumberLike) {
      return PLACEHOLDER;
    }

    return types.length === 1 ? this.readProperties(first, use) : ast.UNRESOLVED;
  }

  /** Returns whether the type names each property, unlike `Record<string, unknown>`. */
  private hasEveryName(type: ts.Type): boolean {
    return this.checker.getIndexInfosOfType(type).length === 0;
  }

  /** Reads conditions and parameters, unless the type doesn't tell which of them there are. */
  private readProperties(type: ts.Type, use: ArgumentUse): unknown {
    const isObject = type.flags & typescript.TypeFlags.Object;
    const isKnown = isObject && this.hasEveryName(type);
    const properties = isKnown ? this.checker.getPropertiesOfType(type) : [];

    const entries = properties.map((property) => {
      const isMissingCondition = use === "sql" && property.flags & typescript.SymbolFlags.Optional;
      return [
        property.name,
        isMissingCondition ? ast.UNRESOLVED : this.readProperty(property, use),
      ];
    });

    return entries.length === 0 || entries.some(([, value]) => value === ast.UNRESOLVED)
      ? ast.UNRESOLVED
      : Object.fromEntries(entries);
  }

  /** A parameter is never SQL, so its type is enough. */
  private readProperty(property: ts.Symbol, use: ArgumentUse): unknown {
    const { valueDeclaration } = property;
    const isWritten = valueDeclaration && typescript.isPropertyAssignment(valueDeclaration);

    return isWritten && use !== "parameters"
      ? this.readArgument(valueDeclaration.initializer, "value")
      : this.readType(this.checker.getTypeOfSymbol(property), "value");
  }
}
