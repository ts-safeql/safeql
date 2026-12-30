import {
  AnnotationComparer,
  type ComparableType,
  type CompareOptions,
  type Diagnostic,
  type EngineOptions,
  formatAnnotation,
  RowTypeMerger,
} from "@ts-safeql/engine";
import type {
  ConnectionDescriptor,
  QueryOutcome,
  WorkerRequest,
  WorkerResponse,
} from "../workers/check-sql.messages";
import {
  PluginManager,
  PluginProjectFactsReader,
  matchesQueryNodeSelector,
  type PluginProjectFacts,
  type PluginResolvedTarget,
  type QueryNodeSelector,
  type ResolvedQuery,
  type ResultTransform,
  type SafeQLPlugin,
  type TargetMatch,
  type TextQuery,
} from "@ts-safeql/plugin-utils";
import { deepMergeDefaults, doesMatchPattern, InvalidConfigError } from "@ts-safeql/shared";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import type { JSONSchema4 } from "@typescript-eslint/utils/json-schema";
import { AnnotationResolver, UnresolvedTypeReference } from "../adapters/annotation-ts";
import { TemplateQueryBuilder, type SourceQuery } from "../adapters/source-ts";
import { mapWholeQuery, type QueryVersion } from "../adapters/query-draft";
import { TextQueryBuilder } from "../adapters/text-query";
import { TsTypeFactsResolver } from "../adapters/typefacts-ts";
import { isInEditorEnv } from "../utils/is-in-editor";
import { memoize } from "../utils/memoize";
import {
  assertSameTypeScript,
  hasParserServicesWithTypeInformation,
} from "../utils/parser-services";
import {
  ConnectionTarget,
  RuleOptionConnection,
  RuleOptions,
  TagTarget,
  WrapperTarget,
  defaultInferLiteralOptions,
  defaultMaxQueryVersions,
} from "./RuleOptions";
import { getConfigFromFileWithContext } from "./check-sql.config";
import {
  CheckSqlReporter,
  messages,
  type CheckSqlFinding,
  type RuleContext,
  type RuleMessage,
} from "./check-sql.reporter";
import z from "zod";

/** What the rule needs from the place it runs in, such as Node.js or a browser. */
export interface CheckSqlPlatform {
  /** Checks the queries of a file and returns when every answer is ready. */
  checkQueries(requests: readonly WorkerRequest[]): readonly WorkerResponse[];
  findProjectDir(filename: string): string;
}

export function createCheckSqlRule(
  platform: CheckSqlPlatform,
): TSESLint.RuleModule<RuleMessage, RuleOptions> {
  return {
    meta: {
      fixable: "code",
      hasSuggestions: true,
      docs: {
        description: "Ensure that sql queries have type annotations",
        url: "https://github.com/ts-safeql/safeql",
      },
      messages: messages,
      type: "problem",
      schema: z.toJSONSchema(RuleOptions, { target: "draft-4" }) as JSONSchema4,
    },
    defaultOptions: [],
    create(context) {
      return checkSqlListener(context, platform);
    },
  };
}

function checkSqlListener(context: RuleContext, platform: CheckSqlPlatform): TSESLint.RuleListener {
  if (!/\.(ts|tsx|mts|mtsx)$/.test(context.filename)) {
    return {};
  }

  const collector = new QuerySiteCollector(context, platform);
  const outcomes = new QueryOutcomeChecker(context.sourceCode);
  const reporter = new CheckSqlReporter(context);

  const report = (findings: readonly CheckSqlFinding[]) => {
    findings.forEach((finding) => reporter.report(finding));
  };

  const listener: TSESLint.RuleListener = {
    TaggedTemplateExpression(tag) {
      report(collector.collectTag(tag));
    },
    "Program:exit"() {
      const groups = collector.groupSites();

      if (groups.length === 0) {
        return;
      }

      const responses = platform.checkQueries(groups.map(({ request }) => request));
      fatalError = outcomes.findFatalError(groups, responses) ?? fatalError;
      report(outcomes.check(groups, responses));
    },
  };

  if (collector.callSelectors.length > 0) {
    listener.CallExpression = (node) => {
      report(collector.collectCall(node));
    };
  }

  return listener;
}

let fatalError: { message: string } | undefined;

const pluginManager = new PluginManager();

const ANY_TAG: ConnectionTarget = { tag: { regex: ".*" } };

interface PluginContext {
  plugins: readonly SafeQLPlugin[];
  targetMatch: TargetMatch | false | undefined;
}

type TypeFactsLookup = TsTypeFactsResolver | "linter-without-types" | "parser-without-program";

interface ResolvedConnection {
  readonly plugins: ConnectionPluginsAccessor;
  readonly connection: RuleOptionConnection;
  readonly pluginTargets: readonly ConnectionTarget[];
  readonly facts: TypeFactsLookup;
}

interface SiteDraft {
  tag: TSESTree.Node;
  resolved: ResolvedConnection;
  target: ConnectionTarget;
  typeParameter?: TSESTree.TSTypeParameterInstantiation;
  baseNode: TSESTree.Node;
  query?: ResolvedQuery | TextQuery;
  pluginCtx?: PluginContext;
}

interface QuerySite {
  tag: TSESTree.Node;
  target: ConnectionTarget;
  typeParameter?: TSESTree.TSTypeParameterInstantiation;
  baseNode: TSESTree.Node;
  query?: ResolvedQuery | TextQuery;
  pluginCtx?: PluginContext;
  connection: RuleOptionConnection;
  annotations: AnnotationResolver;
  facts: TsTypeFactsResolver | null;
  versions: readonly QueryVersion[];
  hasEveryVersion: boolean;
}

interface SourceQueryOptions {
  facts: TsTypeFactsResolver | null;
  maxVersions: number;
}

interface SourceQuerySite {
  tag: TSESTree.Node;
  baseNode: TSESTree.Node;
  query?: ResolvedQuery | TextQuery;
  pluginCtx?: PluginContext;
}

type SiteGroup = { request: WorkerRequest; sites: QuerySite[] };

type ConnectionCheck<T extends ConnectionTarget> = {
  tag: TSESTree.TaggedTemplateExpression;
  resolved: ResolvedConnection;
  target: T;
  pluginCtx: PluginContext;
};

class QuerySiteCollector {
  readonly callSelectors: readonly QueryNodeSelector[];
  private readonly projectDir: string;
  private readonly connections: readonly ResolvedConnection[];
  private readonly sites: QuerySite[] = [];

  constructor(
    private readonly context: RuleContext,
    platform: CheckSqlPlatform,
  ) {
    const projectDir = memoize({
      key: context.filename,
      value: () => platform.findProjectDir(context.filename),
    });

    const config = memoize({
      key: JSON.stringify({ key: "config", options: context.options, projectDir }),
      value: () => getConfigFromFileWithContext({ context, projectDir }),
    });

    this.projectDir = projectDir;

    this.connections = [config.connections].flat().map((connection) => {
      return this.resolveConnection(connection);
    });

    this.callSelectors = this.connections.flatMap(({ plugins }) => {
      return plugins.listCallSelectors();
    });
  }

  collectTag(tag: TSESTree.TaggedTemplateExpression): CheckSqlFinding[] {
    return this.connections.flatMap((resolved) => {
      const targetMatch = resolved.plugins.matchTarget(tag, resolved.facts);
      const pluginCtx: PluginContext = { plugins: resolved.plugins.plugins, targetMatch };
      const targets = resolved.connection.targets ?? [];
      const checked = targetMatch ? this.resolvePluginTagTargets(tag, resolved) : targets;

      return checked.flatMap((target) => {
        return this.checkConnection({ tag, resolved, target, pluginCtx });
      });
    });
  }

  private resolvePluginTagTargets(
    tag: TSESTree.TaggedTemplateExpression,
    { connection: { targets = [] }, pluginTargets }: ResolvedConnection,
  ): readonly ConnectionTarget[] {
    const named = targets.find((target) => "tag" in target && this.isTagOf(tag, target));

    if (named !== undefined) {
      return [named];
    }

    const others = targets.filter((target) => !isSkippedTag(target));
    return others.length > 0 ? others : pluginTargets;
  }

  private isTagOf(tag: TSESTree.TaggedTemplateExpression, target: TagTarget): boolean {
    const text = this.context.sourceCode.getText(tag.tag).replace(/^this\./, "");
    return doesMatchPattern({ pattern: target.tag, text });
  }

  collectCall(node: TSESTree.CallExpression): CheckSqlFinding[] {
    if (!this.callSelectors.some((selector) => matchesQueryNodeSelector(node, selector))) {
      return [];
    }

    for (const resolved of this.connections) {
      if (!resolved.plugins.hasCallSelector(node)) {
        continue;
      }

      const { facts } = resolved;

      if (!(facts instanceof TsTypeFactsResolver)) {
        continue;
      }

      const query = resolved.plugins.resolveQuery(node, facts);

      if (query instanceof Error) {
        return [{ kind: "base-error", error: query, tag: node }];
      }

      if (query !== undefined) {
        return this.collectSite({
          tag: node,
          resolved,
          target: { ...ANY_TAG, skipTypeAnnotations: query.skipTypeAnnotations },
          baseNode: node.callee,
          typeParameter: node.typeArguments,
          query,
        });
      }
    }

    return [];
  }

  groupSites(): SiteGroup[] {
    const groups = new Map<string, { request: WorkerRequest; sites: QuerySite[] }>();

    for (const site of this.sites.splice(0)) {
      const request = buildWorkerRequest(site, this.projectDir);
      const key = JSON.stringify(request);
      const group = groups.get(key) ?? { request, sites: [] };
      group.sites.push(site);
      groups.set(key, group);
    }

    return [...groups.values()].map(({ request, sites }) => {
      const versions = sites.flatMap((site) => site.versions);

      const units = versions.map(({ sql, params, sourcemaps, sent }, index) => {
        return { id: String(index), sql, params, sourcemaps, sent };
      });

      return { request: { ...request, units }, sites };
    });
  }

  private resolveConnection(rawConnection: RuleOptionConnection): ResolvedConnection {
    const plugins = new ConnectionPluginsAccessor(
      resolveConnectionPlugins(rawConnection, this.projectDir),
    );

    const program = this.context.sourceCode.parserServices?.program ?? null;
    const project = new PluginProjectFactsReader(program);
    const connection = plugins.applyDefaults(rawConnection, project);
    const defaults = plugins.applyDefaults({ ...rawConnection, targets: undefined }, project);
    const pluginTargets = defaults.targets ?? [ANY_TAG];
    const facts = this.resolveTypeFacts(connection);

    return { plugins, connection, pluginTargets, facts };
  }

  private resolveTypeFacts(connection: RuleOptionConnection): TypeFactsLookup {
    const services = this.context.sourceCode.parserServices;

    if (hasParserServicesWithTypeInformation(services)) {
      assertSameTypeScript(services);
      return new TsTypeFactsResolver({ services, overrides: connection.overrides?.types });
    }

    return services?.program === undefined ? "linter-without-types" : "parser-without-program";
  }

  private checkConnection(params: ConnectionCheck<ConnectionTarget>): CheckSqlFinding[] {
    const { tag, pluginCtx } = params;

    if (pluginCtx.targetMatch === false) {
      return [];
    }

    if (pluginCtx.targetMatch !== undefined) {
      const target: ConnectionTarget = {
        ...params.target,
        skipTypeAnnotations:
          pluginCtx.targetMatch.skipTypeAnnotations ?? params.target.skipTypeAnnotations,
        fieldTransform: pluginCtx.targetMatch.renameFields
          ? undefined
          : params.target.fieldTransform,
      };

      return this.collectSite({
        ...params,
        target,
        baseNode: tag.tag,
        typeParameter: tag.typeArguments,
      });
    }

    if ("tag" in params.target) {
      return this.checkConnectionByTagExpression({ ...params, target: params.target });
    }

    if ("wrapper" in params.target) {
      return this.checkConnectionByWrapperExpression({ ...params, target: params.target });
    }

    throw new InvalidConfigError(
      `A target needs a "tag" or a "wrapper": ${JSON.stringify(params.target)}`,
    );
  }

  private checkConnectionByTagExpression(params: ConnectionCheck<TagTarget>): CheckSqlFinding[] {
    const { tag, target } = params;

    if (!this.isTagOf(tag, target)) {
      return [];
    }

    return this.collectSite({ ...params, baseNode: tag.tag, typeParameter: tag.typeArguments });
  }

  private checkConnectionByWrapperExpression(
    params: ConnectionCheck<WrapperTarget>,
  ): CheckSqlFinding[] {
    const { tag, target } = params;

    if (!isTagMemberValid(tag)) {
      return [];
    }

    const wrapperNode = getValidParentUntilDepth(tag.parent, target.maxDepth ?? 0);

    if (wrapperNode === null) {
      return [];
    }

    const calleeAsText = this.context.sourceCode.getText(wrapperNode.callee).replace(/^this\./, "");

    if (!doesMatchPattern({ pattern: target.wrapper, text: calleeAsText })) {
      return [];
    }

    return this.collectSite({
      ...params,
      baseNode: wrapperNode.callee,
      typeParameter: wrapperNode.typeArguments,
    });
  }

  private collectSite({ resolved, ...draft }: SiteDraft): CheckSqlFinding[] {
    const { tag, target } = draft;
    const { connection, facts } = resolved;

    if (fatalError !== undefined) {
      const hint = isInEditorEnv()
        ? "If you think this is a bug, please open an issue. If not, please try to fix the error and restart ESLint."
        : "If you think this is a bug, please open an issue.";

      return [{ kind: "base-error", error: fatalError, tag, hint }];
    }

    const invalidColumnKey = findInvalidColumnKey(connection);

    if (invalidColumnKey !== undefined) {
      const message = `Internal error: Invalid override column key: ${invalidColumnKey}. Expected format: table.column`;
      return [{ kind: "base-error", error: { message }, tag }];
    }

    if (facts === "parser-without-program") {
      return [{ kind: "invalid-config", message: "Parser services are not available", tag }];
    }

    const typedFacts = facts === "linter-without-types" ? null : facts;
    const maxVersions = connection.maxQueryVersions ?? defaultMaxQueryVersions;
    const query = this.resolveSourceQuery(draft, { facts: typedFacts, maxVersions });

    if (query.kind === "invalid") {
      return [{ ...query, kind: "invalid-query" }];
    }

    if (query.kind === "query") {
      const transform = findPluginTransform(draft) ?? target.transform;

      this.sites.push({
        ...draft,
        connection,
        annotations: new AnnotationResolver({
          facts: typedFacts,
          sourceCode: this.context.sourceCode,
          reserved: new Set([
            ...collectReservedTypes(connection),
            ...listTransformTypes(transform),
          ]),
        }),
        facts: typedFacts,
        ...query,
      });
    }

    return [];
  }

  private resolveSourceQuery(draft: SourceQuerySite, options: SourceQueryOptions): SourceQuery {
    const { tag, baseNode, query } = draft;

    if (query?.kind === "text") {
      return options.facts === null
        ? { kind: "skip" }
        : new TextQueryBuilder(tag, query, {
            facts: options.facts,
            sourceCode: this.context.sourceCode,
          }).build();
    }

    if (query !== undefined) {
      const text = this.context.sourceCode.getText(tag);
      const original = { start: 0, end: text.length, text };

      const versions = [query, ...(query.otherVersions ?? [])].map((version) => {
        const { text: sql, sourcemaps: mapped = [], choices } = version;
        const sourcemaps = [...mapped, mapWholeQuery(sql, original)];
        return { conditions: [], sql, params: [], sourcemaps, choices, sent: undefined };
      });

      return { kind: "query", versions, hasEveryVersion: true };
    }

    if (tag.type !== "TaggedTemplateExpression") {
      return { kind: "skip" };
    }

    const plugins = draft.pluginCtx?.plugins ?? [];
    const sourceCode = this.context.sourceCode;
    const sendsTypes = this.isPrismaMethod(baseNode);
    const { sendsUntypedValues = false } = draft.pluginCtx?.targetMatch || {};
    const context = { ...options, sourceCode, plugins, sendsTypes, sendsUntypedValues };
    return new TemplateQueryBuilder(tag.quasi, context).build();
  }

  private isPrismaMethod(node: TSESTree.Node): boolean {
    if (node.type !== "MemberExpression" || node.property.type !== "Identifier") {
      return false;
    }

    const { object, property } = node;

    switch (property.name) {
      case "$queryRaw":
      case "$executeRaw":
        return true;
      case "sql":
        return object.type === "Identifier" && this.getImportedName(object) === "Prisma";
      default:
        return false;
    }
  }

  private getImportedName(identifier: TSESTree.Identifier): string {
    const { references } = this.context.sourceCode.getScope(identifier);
    const reference = references.find((candidate) => candidate.identifier === identifier);
    const imported = reference?.resolved?.defs.at(0)?.node;

    return imported?.type === "ImportSpecifier" && imported.imported.type === "Identifier"
      ? imported.imported.name
      : identifier.name;
  }
}

function resolveConnectionPlugins(
  connection: RuleOptionConnection,
  projectDir: string,
): SafeQLPlugin[] {
  if (!("plugins" in connection) || !connection.plugins?.length) {
    return [];
  }

  return pluginManager.resolvePluginsSync(connection.plugins, projectDir);
}

function findInvalidColumnKey(connection: RuleOptionConnection) {
  return Object.keys(connection.overrides?.columns ?? {}).find((key) => !key.includes("."));
}

function collectReservedTypes(connection: RuleOptionConnection): Set<string> {
  return memoize({
    key: `reserved-types:${JSON.stringify(connection.overrides)}`,
    value: () => {
      const typeNames = Object.values(resolveReturnTypes(connection));
      const columnTypes = Object.values(connection.overrides?.columns ?? {});
      return new Set<string>([...typeNames, ...columnTypes]);
    },
  });
}

const TYPE_NAME = /[A-Za-z_$][\w$.]*(?![\w$.]*\s*[<:?(])/g;

function listTransformTypes(transform: ResultTransform | ConnectionTarget["transform"]): string[] {
  return [transform]
    .flat()
    .filter((step) => typeof step === "string")
    .flatMap((step) => step.match(TYPE_NAME) ?? []);
}

function isTagMemberValid(expr: TSESTree.TaggedTemplateExpression): boolean {
  switch (expr.tag.type) {
    case "Identifier":
    case "CallExpression":
      return true;
    case "MemberExpression":
      return expr.tag.property.type === "Identifier";
    default:
      return false;
  }
}

function getValidParentUntilDepth(node: TSESTree.Node, depth: number) {
  if (node.type === "CallExpression" && node.callee.type === "MemberExpression") {
    return node;
  }

  if (depth > 0 && node.parent) {
    return getValidParentUntilDepth(node.parent, depth - 1);
  }

  return null;
}

function buildWorkerRequest(site: QuerySite, projectDir: string): WorkerRequest {
  const { connection, target } = site;

  return {
    version: 2,
    projectDir,
    connection: toConnectionDescriptor(connection),
    keepAlive: connection.keepAlive ?? true,
    options: {
      arrayElements: "assume-non-null",
      checkUnions: false,
      stringOverrides: resolveStringOverrides(connection),
    },
    renderOptions: {
      overrides: {
        types: resolveReturnTypes(connection),
        columns: connection.overrides?.columns ?? {},
      },
      fieldTransform: target.fieldTransform ?? null,
    },
    units: [],
  };
}

function resolveReturnTypes({ overrides }: RuleOptionConnection): Record<string, string> {
  return Object.fromEntries(
    Object.entries(overrides?.types ?? {}).flatMap(([name, override]) => {
      const type = typeof override === "string" ? override : override.return;
      return type === undefined ? [] : [[name, type]];
    }),
  );
}

function resolveStringOverrides({
  overrides,
}: RuleOptionConnection): EngineOptions["stringOverrides"] {
  return Object.fromEntries(
    Object.entries(overrides?.types ?? {}).map(([name, override]) => {
      const pattern = typeof override === "string" ? override : override.parameter;
      return [name, STRING_TYPES.filter((text) => doesMatchPattern({ pattern, text }))];
    }),
  );
}

const STRING_TYPES = ["string", "string[]"] as const;

function toConnectionDescriptor(connection: RuleOptionConnection): ConnectionDescriptor {
  if ("databaseUrl" in connection) {
    return { kind: "databaseUrl", databaseUrl: connection.databaseUrl };
  }

  if ("migrationsDir" in connection) {
    return {
      kind: "migrations",
      migrationsDir: connection.migrationsDir,
      connectionUrl: connection.connectionUrl ?? DEFAULT_CONNECTION_URL,
      databaseName: connection.databaseName ?? null,
      watchMode: connection.watchMode ?? true,
      plugins: listPluginEntries(connection),
    };
  }

  if (connection.plugins && connection.plugins.length > 0) {
    return { kind: "plugins", plugins: listPluginEntries(connection) };
  }

  throw new Error(
    "Invalid connection configuration: must specify databaseUrl, migrationsDir, or plugins",
  );
}

const DEFAULT_CONNECTION_URL = "postgres://postgres:postgres@localhost:5432/postgres";

function listPluginEntries(connection: RuleOptionConnection) {
  return (connection.plugins ?? []).map((plugin) => ({
    package: plugin.package,
    config: plugin.config ?? {},
  }));
}

function runPlugin<T>(run: () => T): T | Error {
  try {
    return run();
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

class ConnectionPluginsAccessor {
  constructor(readonly plugins: readonly SafeQLPlugin[]) {}

  hasCallSelector(node: TSESTree.CallExpression): boolean {
    return this.plugins.some((plugin) => hasCallSelector(plugin, node));
  }

  resolveQuery(
    node: TSESTree.CallExpression,
    facts: TsTypeFactsResolver,
  ): ResolvedQuery | TextQuery | Error | undefined {
    const resolveContext = facts.contexts.buildResolveQueryContext(node);

    for (const plugin of this.plugins) {
      if (!hasCallSelector(plugin, node)) {
        continue;
      }

      const result = runPlugin(() => plugin.resolveQuery?.(resolveContext));

      if (result !== "skip" && result !== undefined) {
        return result;
      }
    }

    return undefined;
  }

  matchTarget(
    tag: TSESTree.TaggedTemplateExpression,
    facts: TypeFactsLookup,
  ): TargetMatch | false | undefined {
    if (!(facts instanceof TsTypeFactsResolver)) {
      return undefined;
    }

    for (const plugin of this.plugins) {
      const result = plugin.onTarget?.({
        node: tag,
        context: facts.contexts.buildTargetContext(tag),
      });

      if (result !== undefined) {
        return result;
      }
    }

    return undefined;
  }

  applyDefaults(
    connection: RuleOptionConnection,
    project: PluginProjectFacts,
  ): RuleOptionConnection {
    return this.plugins.reduce((merged, { connectionDefaults }) => {
      if (!connectionDefaults) {
        return merged;
      }

      const defaults =
        typeof connectionDefaults === "function" ? connectionDefaults(project) : connectionDefaults;

      return deepMergeDefaults(merged, defaults);
    }, connection);
  }

  listCallSelectors(): QueryNodeSelector[] {
    return this.plugins.flatMap((plugin) => {
      return (plugin.queryNodeKinds ?? []).filter((selector) => selector.kind === "CallExpression");
    });
  }
}

function isSkippedTag(target: ConnectionTarget): boolean {
  return "tag" in target && target.skipTypeAnnotations === true;
}

function hasCallSelector(plugin: SafeQLPlugin, node: TSESTree.CallExpression): boolean {
  return (plugin.queryNodeKinds ?? []).some((selector) => matchesQueryNodeSelector(node, selector));
}

/** PostgreSQL quotes the name of a column only when the query doesn't name its table. */
const OUTSIDE_PART = /FROM-clause entry for table|^column "[^"]+" does not exist/;

/** Returns whether a part of a query, such as a condition, reads something of a table that the rest can have. */
function isOutsidePart({ query }: QuerySite, { message }: Diagnostic): boolean {
  return query?.kind === "sql" && query.isPart === true && OUTSIDE_PART.test(message);
}

type GetComparableString = (target: ComparableType) => string;

type CheckTargetTypesOptions = {
  site: QuerySite;
  tag: TSESTree.TaggedTemplateExpression;
  facts: TsTypeFactsResolver;
  output: ComparableType;
  typeCheck: NonNullable<TargetMatch["typeCheck"]>;
  getComparableString: GetComparableString;
};

type CheckAnnotationOptions = {
  site: QuerySite;
  output: ComparableType | null;
  comparer: AnnotationComparer;
  merger: RowTypeMerger;
};

type CheckCallTypesOptions = {
  site: QuerySite;
  tag: TSESTree.CallExpression;
  facts: TsTypeFactsResolver;
  output: ComparableType | null;
  typeCheck: NonNullable<ResolvedQuery["typeCheck"]>;
  getComparableString: GetComparableString;
};

class QueryOutcomeChecker {
  constructor(private readonly sourceCode: Readonly<TSESLint.SourceCode>) {}

  findFatalError(
    groups: readonly SiteGroup[],
    responses: readonly WorkerResponse[],
  ): { message: string } | undefined {
    const errors = groups.flatMap(({ sites }, index) => {
      const response = responses[index];

      if (response.kind === "outcomes" || !sites.some(isKeptAlive)) {
        return [];
      }

      return [response.error];
    });

    return errors.at(-1);
  }

  check(groups: readonly SiteGroup[], responses: readonly WorkerResponse[]): CheckSqlFinding[] {
    return groups.flatMap(({ sites }, index) => {
      const response = responses[index];
      let checked = 0;

      return sites.flatMap((site): CheckSqlFinding[] => {
        if (response.kind !== "outcomes") {
          return [{ kind: "base-error", error: response.error, tag: site.tag }];
        }

        const start = checked;
        checked += site.versions.length;
        return this.checkOutcomes(site, response.outcomes.slice(start, checked));
      });
    });
  }

  private checkOutcomes(site: QuerySite, outcomes: readonly QueryOutcome[]): CheckSqlFinding[] {
    const { tag, facts, versions } = site;

    const failed = outcomes.flatMap((outcome, index) => {
      const { conditions, sourcemaps, choices } = versions[index];
      const [diagnostic] = outcome.kind === "diagnostics" ? outcome.diagnostics : [];
      return diagnostic === undefined ? [] : [{ conditions, sourcemaps, choices, diagnostic }];
    });

    const working = versions.filter((_, index) => outcomes[index].kind === "ok");
    const workingChoices = new Set(working.flatMap(({ choices }) => choices ?? []));

    const failures = failed.filter(({ diagnostic, choices }) => {
      const canWork = choices?.length && choices.every((choice) => workingChoices.has(choice));
      return !canWork && !isOutsidePart(site, diagnostic);
    });

    if (failures.length > 0) {
      const accepted = working.map(({ conditions }) => conditions);
      return [{ kind: "diagnostics", tag, failures, accepted }];
    }

    const known = outcomes.filter(({ kind }) => kind !== "diagnostics");

    if (known.length === 0) {
      return [];
    }

    const { typeCheck, renameFields } = site.pluginCtx?.targetMatch || {};

    const rows = known.map((outcome) => {
      const row = outcome.kind === "ok" ? outcome.output : null;
      return renameFields && row ? renameFields(toPluginTarget(row)) : row;
    });

    const comparer = new AnnotationComparer({
      ...toCompareOptions(site.connection),
      transform: getPluginTransform(site, known) ?? site.target.transform,
    });

    const getComparableString = (target: ComparableType) => comparer.toComparableText(target);
    const merger = new RowTypeMerger(getComparableString);

    const [shortest] = rows;

    const isTypeKnown =
      site.hasEveryVersion ||
      rows.every((row) => row === null || (shortest && merger.hasType(shortest, row)));

    if (!isTypeKnown) {
      return [];
    }

    const output = merger.merge(rows);

    if (typeCheck && output && facts && tag.type === "TaggedTemplateExpression") {
      const merged = merger.mergeColumns(output);
      const options = { site, tag, facts, typeCheck, getComparableString };
      const findings = this.checkTargetTypes({ ...options, output });

      return merged && this.checkTargetTypes({ ...options, output: merged }).length === 0
        ? []
        : findings;
    }

    const checkCall = site.query?.kind === "sql" ? site.query.typeCheck : undefined;

    if (checkCall && facts && tag.type === "CallExpression") {
      const options = { site, tag, facts, output, getComparableString };
      return this.checkCallTypes({ ...options, typeCheck: checkCall });
    }

    if (site.target.skipTypeAnnotations === true) {
      return [];
    }

    return this.checkAnnotation({ site, output, comparer, merger });
  }

  private checkTargetTypes({
    site,
    tag,
    facts,
    output,
    typeCheck,
    getComparableString,
  }: CheckTargetTypesOptions): CheckSqlFinding[] {
    const result = typeCheck({
      ...facts.contexts.buildTargetContext(tag),
      node: tag,
      output: toPluginTarget(output),
      sourceCode: this.sourceCode,
      getComparableString,
    });

    if (!result) {
      return [];
    }

    return [
      {
        kind: "type-check",
        result,
        defaultNode: tag.tag,
        enforceType: site.connection.enforceType,
      },
    ];
  }

  private checkAnnotation({
    site,
    output,
    comparer,
    merger,
  }: CheckAnnotationOptions): CheckSqlFinding[] {
    const { tag, connection, facts, typeParameter } = site;

    if (
      tag.type === "CallExpression" &&
      facts &&
      !facts.canCalleeTakeTypeArgument(facts.createRef(tag))
    ) {
      return [];
    }

    const expected = this.resolveExpectedRowType(site, typeParameter?.params ?? []);

    if (expected instanceof UnresolvedTypeReference) {
      return [{ kind: "type-reference-skipped", node: expected.node }];
    }

    const isFromPlugin = site.query?.kind === "text" || findPluginTransform(site) !== undefined;
    const row = output ?? (typeParameter && isFromPlugin ? UNKNOWN_ROW : null);
    const canBeWider = !site.hasEveryVersion && expected !== null && row !== null;

    const comparison = comparer.compare({
      actual: canBeWider ? merger.widenColumns(row, expected) : row,
      expected,
      hasAnnotation: Boolean(typeParameter),
    });

    if (comparison.kind === "different" && comparison.fixText === this.getTypeText(typeParameter)) {
      return [];
    }

    return [
      {
        kind: "comparison",
        comparison,
        tag,
        baseNode: site.baseNode,
        typeParameter,
        enforceType: connection.enforceType,
      },
    ];
  }

  private getTypeText(typeParameter: QuerySite["typeParameter"]): string | undefined {
    const [annotation] = typeParameter?.params ?? [];
    return annotation && this.sourceCode.getText(annotation);
  }

  private checkCallTypes({
    site,
    tag,
    facts,
    output,
    typeCheck,
    getComparableString,
  }: CheckCallTypesOptions): CheckSqlFinding[] {
    const { connection, annotations } = site;
    const comparer = new AnnotationComparer(toCompareOptions(connection));

    const results = typeCheck({
      terminal: tag,
      output: output === null ? null : toPluginTarget(output),
      types: facts.contexts.types,
      sourceCode: this.sourceCode,
      getComparableString,
      resolveExpectedType: (typeNode) => {
        return toPluginTarget(annotations.resolve(typeNode));
      },
    });

    return (results ?? []).map((result): CheckSqlFinding => {
      const { enforceType } = connection;

      if (!("kind" in result)) {
        return { kind: "type-check", result, defaultNode: tag, enforceType };
      }

      if (result.kind !== "type-annotation") {
        const message = `A plugin returned a type check result SafeQL does not support. Annotation checks now return { kind: "type-annotation" } with both types, in place of "incorrect-type-annotation".`;
        return { kind: "base-error", error: { message }, tag };
      }

      const { expected, actual, typeParameter } = result;
      const comparison = comparer.compare({ expected, actual, hasAnnotation: true });
      return { kind: "comparison", comparison, tag, baseNode: tag, typeParameter, enforceType };
    });
  }

  private resolveExpectedRowType(
    site: QuerySite,
    annotations: readonly TSESTree.TypeNode[],
  ): ComparableType | null | UnresolvedTypeReference {
    const [annotation] = annotations;

    try {
      return annotations.length === 1 ? site.annotations.resolve(annotation) : null;
    } catch (error) {
      if (!(error instanceof UnresolvedTypeReference)) {
        throw error;
      }

      return error;
    }
  }
}

const UNKNOWN_ROW: ComparableType = { kind: "type", value: "unknown" };

function findPluginTransform({ query, pluginCtx }: SourceQuerySite): ResultTransform | undefined {
  const { transform } = query?.kind === "text" ? query : pluginCtx?.targetMatch || {};
  return transform;
}

function getPluginTransform(site: QuerySite, [outcome]: readonly QueryOutcome[]) {
  const transform = findPluginTransform(site);

  if (typeof transform !== "function") {
    return transform;
  }

  return outcome.kind === "ok" ? transform(outcome.statement) : undefined;
}

function isKeptAlive(site: QuerySite) {
  return site.connection.keepAlive === true;
}

function toCompareOptions(connection: RuleOptionConnection): CompareOptions {
  return {
    nullAsOptional: connection.nullAsOptional ?? false,
    nullAsUndefined: connection.nullAsUndefined ?? false,
    inferLiterals: connection.inferLiterals ?? defaultInferLiteralOptions,
  };
}

function toPluginTarget(target: ComparableType): PluginResolvedTarget {
  switch (target.kind) {
    case "type":
      return { kind: "type", value: target.value };
    case "literal":
      return { kind: "literal", value: target.value, base: toPluginTarget(target.base) };
    case "union":
      return { kind: "union", value: target.value.map(toPluginTarget) };
    case "array":
      return { kind: "array", value: toPluginTarget(target.value) };
    case "tuple":
      return { kind: "type", value: formatAnnotation(target) };
    case "object":
      return {
        kind: "object",
        value: target.value.map(([key, value, optional]) => [key, toPluginTarget(value), optional]),
      };
  }
}
