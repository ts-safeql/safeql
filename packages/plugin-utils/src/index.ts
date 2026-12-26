import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import type { Sql } from "postgres";
import type * as ts from "typescript";
import type { StaticValue } from "./ast";

export type { StaticValue };

export type QuerySourceMapEntry = {
  original: {
    start: number;
    end: number;
    text: string;
  };
  generated: {
    start: number;
    end: number;
    text: string;
  };
};

export type Unresolved = { readonly unresolved: true };

export interface IsImportedFromOptions {
  /** An identifier, or the property of a member expression. */
  node: TSESTree.Node;
  moduleName: string;
  exportName?: string;
}

/** Answers a plugin's questions about types, the same way on every TypeScript version. */
export interface PluginTypeFacts {
  getTypeText(node: TSESTree.Node): string;
  getApparentTypeText(node: TSESTree.Node): string;
  /** Returns the property names of the node's type, and of every member when the type is a union. */
  listPropertyNames(node: TSESTree.Node): readonly string[];
  listBaseTypeNames(node: TSESTree.Node): readonly string[];
  getArrayElementTypeText(node: TSESTree.Node): string | null;
  listTupleElementTypeTexts(node: TSESTree.Node): readonly string[] | null;
  /** Returns whether the node names something imported from `moduleName` or declared in it. */
  isImportedFrom(options: IsImportedFromOptions): boolean;
  /** Returns the expression an identifier is bound to, following it across files of the program. */
  resolveInitializer(node: TSESTree.Identifier): TSESTree.Expression | null;
  /** Returns the declarations of the identifier's symbol, with aliases resolved, from any file of the program. */
  listDeclarations(node: TSESTree.Identifier): readonly TSESTree.Node[];
  /** Returns whether the identifier names a variable that can get another value, so its initializer proves nothing. */
  isReassignable(node: TSESTree.Identifier): boolean;
  /** Returns the names of the node's type and apparent type that are declared in `moduleName`. */
  listTypeNamesFrom(node: TSESTree.Node, moduleName: string): readonly string[];
  getStaticValue(node: TSESTree.Node): StaticValue | Unresolved;
}

/** Answers a plugin's questions about the whole project that the linted file belongs to. */
export interface PluginProjectFacts {
  /** Returns the names that the project's own files import from `moduleName`, without type-only imports. */
  listImportedNames(moduleName: string): readonly string[];
}

/** Holds the TypeScript checker and node, which can change with any TypeScript release. Hosts without a checker pass `null`. */
export interface UnstableTypeScriptAccess {
  readonly checker: ts.TypeChecker;
  readonly tsNode: ts.Node;
  /** Returns the ESTree node of a TypeScript expression, or `null` when it has none. Missing when SafeQL is older than the plugin. */
  findExpression?(tsNode: ts.Expression): TSESTree.Expression | null;
}

export interface ExpressionContext {
  precedingSQL: string;
  types: PluginTypeFacts;
  typeText: string;
  /** Whether SafeQL reads `template` and `parts`. Missing when SafeQL is older than the plugin. */
  readsTemplates?: boolean;
  unstable_typescript: UnstableTypeScriptAccess | null;
}

/** SQL text and expressions, in the order they are sent. */
export type SqlParts = readonly (string | TSESTree.Expression | OptionalSqlParts)[];

/** Parts that depend on whether `condition` is truthy, such as a filter that is left out. SafeQL uses `whenUnknown` when no other choice in the query tells. */
export interface OptionalSqlParts {
  condition: TSESTree.Expression;
  whenTrue: SqlParts;
  whenFalse: SqlParts;
  whenUnknown: SqlParts;
}

/** SQL for one interpolated expression. `values` has the expression sent for each `$N`, in order, so the check covers the ones that can be null. */
export interface ExpressionSql {
  sql: string;
  values: readonly TSESTree.Expression[];
  /** The `values` that SafeQL gives a type, as it does for a plain `${value}` in the query. The others have only the type `sql` casts them to. */
  plainValues?: readonly TSESTree.Expression[];
  /** The `values` that node-postgres sends itself, which SafeQL types like the `values` of a `ResolvedQuery`. */
  driverValues?: readonly TSESTree.Expression[];
  /** Set it when the library can send something else than a value's type says, such as SQL or a replacement for `undefined`. SafeQL then uses only that a value can be `null`. */
  canReplaceValues?: boolean;
  /** Set it when the expression is a nested template, such as a fragment. SafeQL then reads the template instead of `sql` and `values`, which older versions of SafeQL still use. It calls `onExpression` for each expression in it, where `precedingSQL` starts at this template. */
  template?: TSESTree.TemplateLiteral;
  /** Set it when the expression joins other expressions with SQL, such as `sql.join([a, b], glue)`. SafeQL then reads each expression as if it was written in the query, instead of `sql` and `values`. */
  parts?: SqlParts;
}

export interface TargetContext {
  types: PluginTypeFacts;
  unstable_typescript: UnstableTypeScriptAccess | null;
}

export interface ResolveQueryContext {
  node: TSESTree.CallExpression;
  precedingSQL: string;
  types: PluginTypeFacts;
  /** Facts about the whole project. Missing when SafeQL is older than the plugin. */
  project?: PluginProjectFacts;
  unstable_typescript: UnstableTypeScriptAccess | null;
}

/**
 * Declarative selector for a non-tag query node, matched syntactically.
 * `callee.property.nameIn` admits a non-computed member call whose method name is listed;
 * omit it to admit every `CallExpression` (the plugin must then disown unwanted nodes by
 * returning `"skip"` from `resolveQuery`).
 */
export type QueryNodeSelector =
  | { kind: "CallExpression"; callee?: { property?: { nameIn: string[] } } }
  | { kind: "TaggedTemplateExpression" };

export function matchesQueryNodeSelector(
  node: TSESTree.Node,
  selector: QueryNodeSelector,
): boolean {
  if (selector.kind === "TaggedTemplateExpression") {
    return node.type === "TaggedTemplateExpression";
  }

  if (node.type !== "CallExpression") {
    return false;
  }

  const nameIn = selector.callee?.property?.nameIn;
  if (nameIn === undefined) {
    return true;
  }

  return (
    node.callee.type === "MemberExpression" &&
    !node.callee.computed &&
    node.callee.property.type === "Identifier" &&
    nameIn.includes(node.callee.property.name)
  );
}

/**
 * Passed to `ResolvedQuery.typeCheck`, which runs once the query's row type is known.
 * Use it to validate a user-written `<T>` on an embedded `sql` fragment against the type
 * the database actually produced.
 */
export interface ResolvedQueryTypeCheckContext {
  terminal: TSESTree.CallExpression;
  output: PluginResolvedTarget | null;
  types: PluginTypeFacts;
  sourceCode: Readonly<TSESLint.SourceCode>;
  getComparableString(target: PluginResolvedTarget): string;
  /** Resolves a user-written `<T>` into the same shape as the database output, so the two are comparable. */
  resolveExpectedType(typeNode: TSESTree.TypeNode): PluginResolvedTarget | null;
}

/**
 * A `<T>` annotation for SafeQL to check. SafeQL compares `expected` with `actual` the same way
 * it checks any other annotation, and on a mismatch reports the standard message plus an
 * autofix that rewrites the type parameter to `actual`. `actual` is `null` when the query
 * returns no columns; the autofix then removes the type parameter.
 */
export interface TypeAnnotationCheck {
  kind: "type-annotation";
  typeParameter: TSESTree.TSTypeParameterInstantiation;
  expected: PluginResolvedTarget;
  actual: PluginResolvedTarget | null;
}

export type ResolvedQueryTypeCheckResult = TypeCheckReport | TypeAnnotationCheck;

/** The kind of statement a query runs, which for a `WITH` query is its main one. */
export type StatementKind = "select" | "insert" | "update" | "delete" | "merge" | "command";

/** A target `transform`, such as `"{type}[]"`, or a function that picks one from the kind of statement the query runs. */
export type ResultTransform = string | ((statement: StatementKind) => string);

export interface ResolvedQuery {
  kind: "sql";
  text: string;
  sourcemaps: QuerySourceMapEntry[];
  /** The expressions sent as `$1`, `$2`, … in `text`, which SafeQL types the way node-postgres sends them. */
  values?: readonly TSESTree.Expression[];
  /** Turns the row type into the type the query returns, as a target's `transform` does. */
  transform?: ResultTransform;
  /** Returns one result per problem, or `undefined` when there are none. */
  typeCheck?: (
    ctx: ResolvedQueryTypeCheckContext,
  ) => readonly ResolvedQueryTypeCheckResult[] | undefined;
}

/** The freshly created, empty shadow database to apply the project's migrations to. */
export interface MigrateContext {
  databaseUrl: string;
  sql: Sql;
  migrationsDir: string;
  projectDir: string;
}

/** The freshly created, empty lint database for a plugin to fill. */
export interface BuildDatabaseContext {
  databaseUrl: string;
  sql: Sql;
  projectDir: string;
}

/** A class that an ORM maps to a table, and the file that declares it. */
export interface EntityClass {
  name: string;
  file: string;
}

/** Builds a lint database from `Sources`, which SafeQL stores with it as JSON for the next ESLint process. */
export interface DatabaseBuilder<Sources = unknown> {
  /** Changes when the same files can build something else. Without it, every ESLint process builds the database again. */
  version?: string;
  /** Names what the database is built from, so connections with the same key share it. */
  cacheKey(projectDir: string): string;
  /** Fills the empty database. Add `sources` to an error it throws, so that not every linted file repeats the build. */
  handler(context: BuildDatabaseContext): Promise<Sources>;
  /** Returns the absolute path of every file the database depends on, with the ones added since. */
  listFiles(sources: Sources): readonly string[];
  /** Returns whether the project maps the class to a table of this database. */
  hasEntity?(sources: Sources, entity: EntityClass): boolean;
  /** Returns the same sources without a build, for `hasEntity` on a connection that has a `databaseUrl`. */
  readSources?(projectDir: string): Promise<Sources>;
}

/** A connection that `chooseConnection` can choose. */
export interface PluginConnection<TConfig> {
  /** The options the user gave the plugin on this connection. */
  config: TConfig;
  /** Asks the `hasEntity` of `buildDatabase`, which can build every database first, so call it last. */
  hasEntity(entity: EntityClass): boolean;
}

export interface ChooseConnectionParams<TConfig> {
  /** A tagged template, or a call that `queryNodeKinds` selects. */
  node: TSESTree.TaggedTemplateExpression | TSESTree.CallExpression;
  context: TargetContext;
  /** The connections with the plugin that can check the query, at least two, in the user's order. */
  connections: readonly PluginConnection<TConfig>[];
}

/** The connection a query belongs to. */
export interface ConnectionChoice<TConfig> {
  connection: PluginConnection<TConfig>;
  /** Added when the SQL has an error, to say which database it was checked against and why. */
  note: string;
}

/** The object a plugin's `setup` returns (plus `name`); each property is an optional pipeline hook. */
export interface SafeQLPlugin {
  name: string;

  /**
   * Deep-merged into the connection config; user-provided values win.
   * Return them from a function when they depend on the linted project, such as on its driver.
   */
  connectionDefaults?:
    Record<string, unknown> | ((project: PluginProjectFacts) => Record<string, unknown>);

  createConnection?: {
    /** Connections with the same key are reused. */
    cacheKey: string;
    handler(): Promise<Sql>;
  };

  /** Applies project migrations to the shadow database, replacing the built-in `.sql` runner. Throw to surface failures. */
  migrate?(context: MigrateContext): Promise<void>;

  /** Builds the lint database of a connection that has no `databaseUrl` or `migrationsDir`. */
  buildDatabase?: DatabaseBuilder;

  /** The `chooseConnection` given to `definePlugin`. */
  chooseConnection?(
    params: ChooseConnectionParams<Record<string, unknown>>,
  ): ConnectionChoice<Record<string, unknown>> | undefined;

  /** Returns a `TargetMatch` to check the tag, `false` to skip, or `undefined` to defer. */
  onTarget?(params: {
    node: TSESTree.TaggedTemplateExpression;
    context: TargetContext;
  }): TargetMatch | false | undefined;

  /** Returns the `transform` of a call that a `wrapper` target names, or `undefined` to defer. The target's own wins. */
  onWrapper?(params: {
    node: TSESTree.CallExpression;
    context: TargetContext;
  }): ResultTransform | undefined;

  /** Non-tag query entrypoints (e.g. builder chains), resolved by `resolveQuery`. Rule-only: runs in the checker process. */
  queryNodeKinds?: QueryNodeSelector[];
  resolveQuery?(params: ResolveQueryContext): ResolvedQuery | "skip";

  /** Set it when an expression can choose between SQL fragments, as in ``a ? sql`x` : sql`y` ``. SafeQL then calls `onExpression` for each side and checks every version of the query. */
  checksChoices?: boolean;

  /** Per interpolated expression: SQL with `$N` placeholders, `false` to skip, or `undefined` for the default `$N::type`. */
  onExpression?(params: {
    node: TSESTree.Expression;
    context: ExpressionContext;
  }): string | ExpressionSql | false | undefined;
}

export type PluginResolvedTarget =
  | { kind: "type"; value: string }
  | { kind: "literal"; value: string; base: PluginResolvedTarget }
  | { kind: "union"; value: PluginResolvedTarget[] }
  | { kind: "array"; value: PluginResolvedTarget }
  | { kind: "object"; value: [name: string, type: PluginResolvedTarget, optional?: boolean][] };

/**
 * Whether `actual` (DB-resolved) satisfies `expected` (user-declared): `any`/`unknown` accept
 * anything, unions are compared member-wise, literals satisfy their base type, and objects must
 * declare exactly the same properties.
 */
export function isAssignableTo(
  actual: PluginResolvedTarget,
  expected: PluginResolvedTarget,
): boolean {
  if (expected.kind === "type" && (expected.value === "any" || expected.value === "unknown")) {
    return true;
  }

  if (actual.kind === "type" && actual.value === "any") {
    return true;
  }

  if (actual.kind === "union") {
    return actual.value.every((member) => isAssignableTo(member, expected));
  }

  if (expected.kind === "union") {
    return expected.value.some((member) => isAssignableTo(actual, member));
  }

  if (actual.kind === "literal" && expected.kind === "type") {
    return isLiteralOfType(actual.value, expected.value);
  }

  if (actual.kind === "type" && expected.kind === "type") {
    return actual.value === expected.value;
  }

  if (actual.kind === "literal" && expected.kind === "literal") {
    return actual.value === expected.value;
  }

  if (actual.kind === "array" && expected.kind === "array") {
    return isAssignableTo(actual.value, expected.value);
  }

  if (actual.kind === "object" && expected.kind === "object") {
    if (actual.value.length !== expected.value.length) return false;

    for (const [name, actualType, isActualOptional = false] of actual.value) {
      const expectedProp = expected.value.find(([n]) => n === name);

      if (!expectedProp) {
        return false;
      }

      const [, expectedType, isExpectedOptional = false] = expectedProp;

      if (isActualOptional !== isExpectedOptional || !isAssignableTo(actualType, expectedType)) {
        return false;
      }
    }

    return true;
  }

  return false;
}

function isLiteralOfType(literalValue: string, typeName: string): boolean {
  if (typeName === "string") return literalValue.startsWith("'") || literalValue.startsWith('"');
  if (typeName === "number") return !Number.isNaN(Number(literalValue));
  if (typeName === "boolean") return literalValue === "true" || literalValue === "false";
  if (typeName === "bigint") return literalValue.endsWith("n");
  return false;
}

export interface TypeCheckContext {
  node: TSESTree.TaggedTemplateExpression;
  output: PluginResolvedTarget;
  types: PluginTypeFacts;
  unstable_typescript: UnstableTypeScriptAccess | null;
  sourceCode: Readonly<TSESLint.SourceCode>;
  getComparableString(target: PluginResolvedTarget): string;
}

/** Return from `typeCheck` only on mismatch (`undefined` when types are correct). */
export interface TypeCheckReport {
  message: string;
  node?: TSESTree.Node;
  fix?: { node: TSESTree.Node; text: string };
}

export interface TargetMatch {
  skipTypeAnnotations?: boolean;
  /** Returns the row type with its fields named as the library returns them. Replaces the target's `fieldTransform`. */
  renameFields?: (row: PluginResolvedTarget) => PluginResolvedTarget;
  /** Turns the row type into the type the tag returns. Replaces the target's `transform`. */
  transform?: ResultTransform;
  /** When set, SafeQL delegates type comparison to the plugin. */
  typeCheck?: (ctx: TypeCheckContext) => TypeCheckReport | undefined;
}

export interface PluginDescriptor {
  package: string;
  config?: Record<string, unknown>;
}

export interface DefinePluginOptions<TConfig> {
  /** Prefixed with `safeql-plugin-` automatically. */
  name: string;
  package: string;
  setup: (config: TConfig) => Omit<SafeQLPlugin, "name" | "chooseConnection">;
  /** Chooses the connection a query belongs to, when several use the plugin, or `undefined` to let each decide for itself. */
  chooseConnection?(params: ChooseConnectionParams<TConfig>): ConnectionChoice<TConfig> | undefined;
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export type SafeQLPluginExport<TConfig> = ({} extends TConfig
  ? { (): PluginDescriptor; (config: TConfig): PluginDescriptor }
  : { (config: TConfig): PluginDescriptor }) & {
  factory: (config: TConfig) => SafeQLPlugin;
};

/** The returned function is both the user-facing config helper and (via `.factory`) the worker-side constructor. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export function definePlugin<TConfig extends Record<string, unknown> = {}>(
  options: DefinePluginOptions<TConfig>,
): SafeQLPluginExport<TConfig> {
  const fullName = `safeql-plugin-${options.name}`;

  const configHelper = (config?: TConfig): PluginDescriptor => ({
    package: options.package,
    config: (config ?? {}) as Record<string, unknown>,
  });

  configHelper.factory = (config: TConfig): SafeQLPlugin => ({
    name: fullName,
    chooseConnection: options.chooseConnection,
    ...options.setup(config),
  });

  return configHelper;
}

export { PluginManager, type ResolvedDatabaseBuild } from "./resolve";

/**
 * Loads the `typescript` module on first use.
 * Use it only after `unstable_typescript` or the parser services provide a TypeScript program, so hosts without TypeScript never load it.
 */
export { TS as typescript } from "./ts";

export {
  PluginContextBuilder,
  PluginProjectFactsReader,
  PluginTypeFactsReader,
} from "./typefacts-ts";

export { quoteIdentifier, quoteIdentifierPath, quoteLiteral } from "./sql-text";

/** The `overrides.types` of a library that runs its queries through node-postgres. */
export { NODE_POSTGRES_TYPES } from "./node-postgres";

export * as ast from "./ast";
