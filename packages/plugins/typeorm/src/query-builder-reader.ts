import { ast, typescript } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import type { MethodCall } from "./builder-chain";
import {
  type BuilderCall,
  type EntityClass,
  PLACEHOLDER,
  type QueryBuilderRuntime,
} from "./query-builder-runtime";

type ArgumentUse = "sql" | "parameters" | "value";

const SORT_ORDER = /^(ASC|DESC|NULLS FIRST|NULLS LAST)$/;

/** The types of a built package are next to its code. */
const DECLARATION_FILE = /\.d\.([cm]?)ts$/;

/** A page of raw rows needs two queries, of which the first reads only ids. */
const PAGE_METHODS = ["take", "skip"];

const BUILDER_OWNERS = ["Repository", "EntityManager", "DataSource"];

/** Reads a chain such as `repository.createQueryBuilder("m").where(…).getMany()` and has TypeORM build it. */
export class QueryBuilderReader {
  private readonly symbols: ast.TypeScriptSymbolResolver;

  constructor(
    private readonly checker: ts.TypeChecker,
    private readonly runtime: QueryBuilderRuntime,
  ) {
    this.symbols = new ast.TypeScriptSymbolResolver(checker);
  }

  readSql(chain: MethodCall[]): string | undefined {
    const owner = this.findOwner(chain[0].receiver);
    const isRawPage = chain.at(-1)?.name.text === "getRawAndEntities";
    const calls = chain
      .filter(({ name }) => !(isRawPage && PAGE_METHODS.includes(name.text)))
      .map((call) => this.readCall(call));

    return owner && calls.every((call) => call !== undefined)
      ? this.runtime.buildSql(owner.entity, calls)
      : undefined;
  }

  private findOwner(node: ts.Expression): { entity?: EntityClass } | undefined {
    const type = this.checker.getTypeAtLocation(node);

    if (type.getConstructSignatures().length > 0) {
      return this.toOwner(type);
    }

    const owner = this.findBuilderOwner(type);

    if (owner?.getSymbol()?.name !== "Repository") {
      return owner && {};
    }

    const [entity] = this.checker.getTypeArguments(owner as ts.TypeReference);
    return this.toOwner(entity);
  }

  private toOwner(type: ts.Type): { entity: EntityClass } | undefined {
    const entity = this.findEntity(type);
    return entity && { entity };
  }

  private findBuilderOwner(type: ts.Type): ts.Type | undefined {
    const symbol = type.getSymbol();

    if (
      symbol &&
      BUILDER_OWNERS.includes(symbol.name) &&
      this.symbols.isSymbolImportedFrom(symbol, "typeorm")
    ) {
      return type;
    }

    const declared = symbol && this.checker.getDeclaredTypeOfSymbol(symbol);
    const bases = declared?.isClassOrInterface() ? this.checker.getBaseTypes(declared) : [];
    return bases.map((base) => this.findBuilderOwner(base)).find((owner) => owner !== undefined);
  }

  private findEntity(type: ts.Type): EntityClass | undefined {
    const symbol = type.getSymbol();
    const declaration = symbol?.valueDeclaration;

    if (
      declaration === undefined ||
      !typescript.isClassDeclaration(declaration) ||
      this.symbols.isSymbolImportedFrom(symbol, "typeorm")
    ) {
      return undefined;
    }

    const file = declaration.getSourceFile();
    const entityType = this.checker.getTypeAtLocation(declaration);
    const module = this.checker.getSymbolAtLocation(file);
    const exported =
      module &&
      this.checker.getExportsOfModule(module).find((each) => {
        return this.checker.getDeclaredTypeOfSymbol(each) === entityType;
      });

    const loadedFile = file.fileName.replace(DECLARATION_FILE, ".$1js");
    return exported && this.runtime.findEntity(loadedFile, exported.name);
  }

  private readCall({ name, args }: MethodCall): BuilderCall | undefined {
    const values = args.map((arg, index) => {
      const use = index === 0 && name.text !== "setParameters" ? "sql" : "parameters";
      const isValue = index === 1 && name.text === "setParameter";
      return this.readArgument(arg, isValue ? "value" : use);
    });

    const isUnknown = name.text === "setFindOptions" || values.includes(ast.UNRESOLVED);
    return isUnknown ? undefined : { name: name.text, args: values };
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
      return this.readProperties(this.checker.getTypeAtLocation(argument), use);
    }

    if (typescript.isArrayLiteralExpression(argument)) {
      return this.readList(argument.elements, use);
    }

    return this.readType(this.checker.getTypeAtLocation(argument), use);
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

  /** Reads conditions and parameters, unless the type doesn't tell which of them there are. */
  private readProperties(type: ts.Type, use: ArgumentUse): unknown {
    const isObject = type.flags & typescript.TypeFlags.Object;
    const hasEveryName = this.checker.getIndexInfosOfType(type).length === 0;
    const properties = isObject && hasEveryName ? this.checker.getPropertiesOfType(type) : [];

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
