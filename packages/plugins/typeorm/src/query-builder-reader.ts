import { ast, typescript } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import type { MethodCall } from "./builder-chain";
import {
  type BuilderCall,
  type EntityClass,
  PLACEHOLDER,
  type QueryBuilderRuntime,
} from "./query-builder-runtime";

type ArgumentUse = "sql" | "order" | "value";

const ORDER_METHODS = ["orderBy", "addOrderBy"];

/** The position of the argument that TypeORM sends as a value. */
const VALUE_ARGUMENTS: Record<string, number> = { setParameter: 1 };

/** A page of raw rows needs two queries, of which the first reads only ids. */
const PAGE_METHODS = ["take", "skip"];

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
    const entity = this.findRepositoryEntity(chain[0].receiver);

    if (entity === undefined) {
      return undefined;
    }

    const isRawPage = chain.at(-1)?.name.text === "getRawAndEntities";
    const calls = chain
      .filter(({ name }) => !(isRawPage && PAGE_METHODS.includes(name.text)))
      .map((call) => this.readCall(call));

    return calls.every((call) => call !== undefined)
      ? this.runtime.buildSql(entity, calls)
      : undefined;
  }

  private findRepositoryEntity(node: ts.Expression): EntityClass | undefined {
    const type = this.checker.getTypeAtLocation(node);
    const symbol = type.getSymbol();

    if (symbol?.name !== "Repository" || !this.symbols.isSymbolImportedFrom(symbol, "typeorm")) {
      return undefined;
    }

    const [entity] = this.checker.getTypeArguments(type as ts.TypeReference);
    return this.findEntity(entity);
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
    const module = this.checker.getSymbolAtLocation(file);
    const exported =
      module &&
      this.checker.getExportsOfModule(module).find((each) => {
        return this.checker.getDeclaredTypeOfSymbol(each) === type;
      });

    return exported && this.runtime.findEntity(file.fileName, exported.name);
  }

  private readCall({ name, args }: MethodCall): BuilderCall | undefined {
    const isOrder = ORDER_METHODS.includes(name.text);

    const values = args.map((arg, index) => {
      const sqlUse = isOrder && index > 0 ? "order" : "sql";
      return this.readArgument(arg, index === VALUE_ARGUMENTS[name.text] ? "value" : sqlUse);
    });

    return values.includes(ast.UNRESOLVED) ? undefined : { name: name.text, args: values };
  }

  private readArgument(node: ts.Expression, use: ArgumentUse): unknown {
    const argument = this.symbols.unwrap(node);
    const known = this.symbols.getStaticValue(argument);

    const canGrow = Array.isArray(known) && !typescript.isArrayLiteralExpression(argument);

    if (known !== ast.UNRESOLVED && !canGrow) {
      return known;
    }

    if (typescript.isObjectLiteralExpression(argument)) {
      return this.readObject(argument);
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

  private readObject(node: ts.ObjectLiteralExpression): unknown {
    const entries = node.properties.map((property) => {
      if (typescript.isShorthandPropertyAssignment(property)) {
        return [property.name.text, this.readArgument(property.name, "value")];
      }

      const isPlain =
        typescript.isPropertyAssignment(property) &&
        !typescript.isComputedPropertyName(property.name);

      return isPlain
        ? [property.name.text, this.readArgument(property.initializer, "value")]
        : ["", ast.UNRESOLVED];
    });

    return entries.some(([, value]) => value === ast.UNRESOLVED)
      ? ast.UNRESOLVED
      : Object.fromEntries(entries);
  }

  /** Returns a value that the expression can have when the code runs, or `UNRESOLVED` when its value is SQL. */
  private readType(type: ts.Type, use: ArgumentUse): unknown {
    const nonNullable = this.checker.getNonNullableType(type);
    const types = nonNullable.isUnion() ? nonNullable.types : [nonNullable];
    const [first] = types;

    if (use === "sql" && type.isUnion() && first.isStringLiteral()) {
      return ast.UNRESOLVED;
    }

    if (first.isStringLiteral() || first.isNumberLiteral()) {
      return first.value;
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

    return first.flags & typescript.TypeFlags.NumberLike ? PLACEHOLDER : ast.UNRESOLVED;
  }
}
