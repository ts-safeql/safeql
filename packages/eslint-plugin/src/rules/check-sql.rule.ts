import {
  AnnotationComparer,
  type ComparableType,
  type CompareOptions,
  type EngineOptions,
  RowTypeMerger,
  type TsType,
} from "@ts-safeql/engine";
import type { QueryOutcome, WorkerRequest, WorkerResponse } from "../workers/check-sql.messages";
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
  type StatementKind,
  type TargetMatch,
} from "@ts-safeql/plugin-utils";
import { deepMergeDefaults, doesMatchPattern, InvalidConfigError } from "@ts-safeql/shared";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import type { JSONSchema4 } from "@typescript-eslint/utils/json-schema";
import { AnnotationResolver, UnresolvedTypeReference } from "../adapters/annotation-ts";
import { PluginQueryBuilder } from "../adapters/plugin-query";
import type { QueryVersion } from "../adapters/query-draft";
import { TemplateQueryBuilder, type SourceQuery } from "../adapters/source-ts";
import { TsTypeFactsResolver } from "../adapters/typefacts-ts";
import { isInEditorEnv } from "../utils/is-in-editor";
import { memoize } from "../utils/memoize";
import { findNearestPackageJsonDir } from "../utils/node.utils";
import {
  assertSameTypeScript,
  hasParserServicesWithTypeInformation,
} from "../utils/parser-services";
import { workers } from "../workers";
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
import {
  ConnectionChooser,
  EntityLookupError,
  type ListConnectionsParams,
} from "./connection-chooser";
import { toConnectionDescriptor } from "./connection-descriptor";
import z from "zod";

const checkSql: TSESLint.RuleModule<RuleMessage, RuleOptions> = {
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
    return checkSqlListener(context);
  },
};

export default checkSql;

function checkSqlListener(context: RuleContext): TSESLint.RuleListener {
  if (!/\.(ts|tsx|mts|mtsx)$/.test(context.filename)) {
    return {};
  }

  const collector = new QuerySiteCollector(context);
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

      const responses = workers.check(groups.map(({ request }) => request));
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

export interface ResolvedConnection {
  readonly plugins: ConnectionPluginsAccessor;
  readonly connection: RuleOptionConnection;
  readonly facts: TypeFactsLookup;
  readonly annotations: AnnotationResolver;
  readonly note?: string;
}

interface SiteDraft {
  tag: TSESTree.Node;
  resolved: ResolvedConnection;
  target: ConnectionTarget;
  typeParameter?: TSESTree.TSTypeParameterInstantiation;
  baseNode: TSESTree.Node;
  query?: ResolvedQuery;
  pluginCtx?: PluginContext;
  wrapperTransform?: ResultTransform;
}

interface QuerySite {
  tag: TSESTree.Node;
  target: ConnectionTarget;
  typeParameter?: TSESTree.TSTypeParameterInstantiation;
  baseNode: TSESTree.Node;
  query?: ResolvedQuery;
  pluginCtx?: PluginContext;
  wrapperTransform?: ResultTransform;
  connection: RuleOptionConnection;
  annotations: AnnotationResolver;
  note?: string;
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
  query?: ResolvedQuery;
  pluginCtx?: PluginContext;
}

type SiteGroup = { request: WorkerRequest; sites: QuerySite[] };

type ConnectionCheck<T extends ConnectionTarget> = {
  tag: TSESTree.TaggedTemplateExpression;
  resolved: ResolvedConnection;
  target: T;
  pluginCtx: PluginContext;
};

type ChosenParams = ListConnectionsParams & {
  collect: (connections: readonly ResolvedConnection[]) => CheckSqlFinding[];
};

class QuerySiteCollector {
  readonly callSelectors: readonly QueryNodeSelector[];
  private readonly projectDir: string;
  private readonly connections: readonly ResolvedConnection[];
  private readonly chooser: ConnectionChooser;
  private readonly sites: QuerySite[] = [];

  constructor(private readonly context: RuleContext) {
    const projectDir = memoize({
      key: context.filename,
      value: () => findNearestPackageJsonDir(context.filename),
    });

    const config = memoize({
      key: JSON.stringify({ key: "config", options: context.options, projectDir }),
      value: () => getConfigFromFileWithContext({ context, projectDir }),
    });

    this.projectDir = projectDir;

    this.connections = [config.connections].flat().map((connection) => {
      return this.resolveConnection(connection);
    });

    this.chooser = new ConnectionChooser(this.connections, projectDir);

    this.callSelectors = this.connections.flatMap(({ plugins }) => {
      return plugins.listCallSelectors();
    });
  }

  collectTag(tag: TSESTree.TaggedTemplateExpression): CheckSqlFinding[] {
    return this.collectOnChosen({
      node: tag,
      canCheck: (resolved) => this.canCheckTag(tag, resolved),
      collect: (connections) => this.collectTagOn(tag, connections),
    });
  }

  collectCall(node: TSESTree.CallExpression): CheckSqlFinding[] {
    if (!this.callSelectors.some((selector) => matchesQueryNodeSelector(node, selector))) {
      return [];
    }

    return this.collectOnChosen({
      node,
      canCheck: ({ plugins }) => plugins.hasCallSelector(node),
      collect: (connections) => this.collectCallOn(node, connections),
    });
  }

  private collectOnChosen({ node, canCheck, collect }: ChosenParams): CheckSqlFinding[] {
    try {
      return collect(this.chooser.listConnections({ node, canCheck }));
    } catch (error) {
      if (!(error instanceof EntityLookupError)) {
        throw error;
      }

      return [{ kind: "base-error", error, tag: node }];
    }
  }

  private canCheckTag(
    tag: TSESTree.TaggedTemplateExpression,
    { plugins, connection, facts }: ResolvedConnection,
  ): boolean {
    const match = plugins.matchTarget(tag, facts);

    return match === undefined
      ? this.listNamingTargets(tag, connection).length > 0
      : match !== false;
  }

  private collectTagOn(
    tag: TSESTree.TaggedTemplateExpression,
    connections: readonly ResolvedConnection[],
  ): CheckSqlFinding[] {
    const isNamed = connections.some(({ connection }) => {
      return this.listNamingTargets(tag, connection).length > 0;
    });

    return connections.flatMap((resolved) => {
      const { plugins, connection, facts } = resolved;
      const targetMatch = plugins.matchTarget(tag, facts);
      const pluginCtx: PluginContext = { plugins: plugins.plugins, targetMatch };
      const targets = connection.targets ?? [];

      if (!targetMatch) {
        return targets.flatMap((target) => {
          return this.checkConnection({ tag, resolved, target, pluginCtx });
        });
      }

      const naming = this.listNamingTargets(tag, connection);

      if (naming.length === 0 && isNamed && listTagTargets(connection).length > 0) {
        return [];
      }

      const checked = naming.length > 0 ? naming : [buildUnnamedTarget(connection, targetMatch)];

      return checked.flatMap((target) => {
        return this.checkConnection({ tag, resolved, target, pluginCtx });
      });
    });
  }

  private listNamingTargets(
    tag: TSESTree.TaggedTemplateExpression,
    connection: RuleOptionConnection,
  ): ConnectionTarget[] {
    return (connection.targets ?? []).filter((target) => {
      return "tag" in target
        ? this.isTagOf(tag, target)
        : this.findWrapperCall(tag, target) !== undefined;
    });
  }

  private isTagOf(tag: TSESTree.TaggedTemplateExpression, target: TagTarget): boolean {
    const text = this.context.sourceCode.getText(tag.tag).replace(/^this\./, "");
    return doesMatchPattern({ pattern: target.tag, text });
  }

  private findWrapperCall(
    tag: TSESTree.TaggedTemplateExpression,
    { wrapper, maxDepth = 0 }: WrapperTarget,
  ): TSESTree.CallExpression | undefined {
    const call = isTagMemberValid(tag) ? getValidParentUntilDepth(tag.parent, maxDepth) : null;

    if (call === null) {
      return undefined;
    }

    const text = this.context.sourceCode.getText(call.callee).replace(/^this\./, "");
    return doesMatchPattern({ pattern: wrapper, text }) ? call : undefined;
  }

  private collectCallOn(
    node: TSESTree.CallExpression,
    connections: readonly ResolvedConnection[],
  ): CheckSqlFinding[] {
    for (const resolved of connections) {
      if (!resolved.plugins.hasCallSelector(node)) {
        continue;
      }

      const { facts } = resolved;

      if (!(facts instanceof TsTypeFactsResolver)) {
        continue;
      }

      const query = resolved.plugins.resolveQuery(node, facts);

      if (query !== undefined) {
        return this.collectSite({
          tag: node,
          resolved,
          target: ANY_TAG,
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
    const facts = this.resolveTypeFacts(connection);

    const annotations = new AnnotationResolver({
      facts: facts instanceof TsTypeFactsResolver ? facts : null,
      sourceCode: this.context.sourceCode,
      reserved: collectReservedTypes(connection),
    });

    return { plugins, connection, facts, annotations };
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
    const wrapperNode = this.findWrapperCall(tag, target);

    if (wrapperNode === undefined) {
      return [];
    }

    const { plugins, facts } = params.resolved;
    const wrapperTransform = plugins.findWrapperTransform(wrapperNode, facts);
    const canAnnotate = wrapperTransform === undefined || canTakeTypeArgument(wrapperNode, facts);

    return this.collectSite({
      ...params,
      target: canAnnotate ? target : { ...target, skipTypeAnnotations: true },
      baseNode: wrapperNode.callee,
      typeParameter: wrapperNode.typeArguments,
      wrapperTransform: target.transform === undefined ? wrapperTransform : undefined,
    });
  }

  private collectSite({ resolved, ...draft }: SiteDraft): CheckSqlFinding[] {
    const { tag } = draft;
    const { connection, facts, annotations, note } = resolved;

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
      this.sites.push({
        ...draft,
        connection,
        annotations,
        note,
        facts: typedFacts,
        ...query,
      });
    }

    return [];
  }

  private resolveSourceQuery(draft: SourceQuerySite, options: SourceQueryOptions): SourceQuery {
    const { tag, baseNode, query } = draft;
    const { sourceCode } = this.context;
    const { facts } = options;

    if (query !== undefined && facts !== null) {
      return new PluginQueryBuilder(tag, query, { facts, sourceCode }).build();
    }

    if (tag.type !== "TaggedTemplateExpression") {
      return { kind: "skip" };
    }

    const plugins = draft.pluginCtx?.plugins ?? [];
    const sendsTypes = this.isPrismaTag(baseNode, facts);
    const context = { ...options, sourceCode, plugins, sendsTypes };
    return new TemplateQueryBuilder(tag.quasi, context).build();
  }

  private isPrismaTag(node: TSESTree.Node, facts: TsTypeFactsResolver | null): boolean {
    const typeName = facts?.findTypeName(facts.createRef(node)) ?? "";

    if (PRISMA_METHODS.has(typeName)) {
      return true;
    }

    if (node.type !== "MemberExpression" || node.property.type !== "Identifier") {
      return false;
    }

    const { object, property } = node;

    if (property.name === "sql") {
      return object.type === "Identifier" && this.getImportedName(object) === "Prisma";
    }

    return PRISMA_METHODS.has(property.name);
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

const PRISMA_METHODS = new Set(["$queryRaw", "$executeRaw"]);

function listTagTargets(connection: RuleOptionConnection): TagTarget[] {
  return (connection.targets ?? []).filter((target) => "tag" in target);
}

function buildUnnamedTarget(
  connection: RuleOptionConnection,
  { transform }: TargetMatch,
): ConnectionTarget {
  const targets = [...listTagTargets(connection), ...(connection.targets ?? [])];
  const [inherited] = transform === undefined ? targets : [];

  return {
    ...ANY_TAG,
    transform: inherited?.transform,
    fieldTransform: inherited?.fieldTransform,
  };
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
      const typeNames = Object.values(connection.overrides?.types ?? {}).map((value) => {
        return typeof value === "string" ? value : value.return;
      });

      const columnTypes = Object.values(connection.overrides?.columns ?? {});
      return new Set<string>([...typeNames, ...columnTypes]);
    },
  });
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

function canTakeTypeArgument(call: TSESTree.CallExpression, facts: TypeFactsLookup): boolean {
  return facts instanceof TsTypeFactsResolver
    ? facts.canCalleeTakeTypeArgument(facts.createRef(call))
    : true;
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
        types: connection.overrides?.types ?? {},
        columns: connection.overrides?.columns ?? {},
      },
      fieldTransform: target.fieldTransform ?? null,
    },
    units: [],
  };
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

export class ConnectionPluginsAccessor {
  constructor(readonly plugins: readonly SafeQLPlugin[]) {}

  hasCallSelector(node: TSESTree.CallExpression): boolean {
    return this.plugins.some((plugin) => hasCallSelector(plugin, node));
  }

  resolveQuery(
    node: TSESTree.CallExpression,
    facts: TsTypeFactsResolver,
  ): ResolvedQuery | undefined {
    const resolveContext = facts.contexts.buildResolveQueryContext(node);

    for (const plugin of this.plugins) {
      if (!plugin.resolveQuery || !hasCallSelector(plugin, node)) {
        continue;
      }

      const result = plugin.resolveQuery(resolveContext);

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

  findWrapperTransform(
    call: TSESTree.CallExpression,
    facts: TypeFactsLookup,
  ): ResultTransform | undefined {
    if (!(facts instanceof TsTypeFactsResolver)) {
      return undefined;
    }

    const context = facts.contexts.buildTargetContext(call);

    return this.plugins
      .map((plugin) => plugin.onWrapper?.({ node: call, context }))
      .find((transform) => transform !== undefined);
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

function hasCallSelector(plugin: SafeQLPlugin, node: TSESTree.CallExpression): boolean {
  return (plugin.queryNodeKinds ?? []).some((selector) => matchesQueryNodeSelector(node, selector));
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
  pluginTransform: string | undefined;
  comparer: AnnotationComparer;
  merger: RowTypeMerger;
  getComparableString: GetComparableString;
};

type CheckCallTypesOptions = {
  site: QuerySite;
  tag: TSESTree.CallExpression;
  facts: TsTypeFactsResolver;
  output: ComparableType | null;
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
    const { tag, facts, versions, note } = site;

    const failures = outcomes.flatMap((outcome, index) => {
      const { conditions, sourcemaps } = versions[index];
      const [diagnostic] = outcome.kind === "diagnostics" ? outcome.diagnostics : [];
      return diagnostic === undefined ? [] : [{ conditions, sourcemaps, diagnostic }];
    });

    if (failures.length > 0) {
      const working = versions.filter((_, index) => outcomes[index].kind === "ok");
      const accepted = working.map(({ conditions }) => conditions);
      return [{ kind: "diagnostics", tag, failures, accepted, note }];
    }

    const { typeCheck, renameFields } = site.pluginCtx?.targetMatch || {};

    const passed = outcomes.filter((outcome) => outcome.kind === "ok");

    const rows = passed.map(({ output }) => {
      return renameFields && output ? renameFields(toPluginTarget(output)) : output;
    });

    const [{ statement }] = passed;
    const pluginTransform = resolvePluginTransform(site, statement);

    const comparer = new AnnotationComparer({
      ...toCompareOptions(site.connection),
      transform: pluginTransform ?? site.target.transform,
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

    if (site.target.skipTypeAnnotations === true) {
      return [];
    }

    return this.checkAnnotation({
      site,
      output,
      pluginTransform,
      comparer,
      merger,
      getComparableString,
    });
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
    pluginTransform,
    comparer,
    merger,
    getComparableString,
  }: CheckAnnotationOptions): CheckSqlFinding[] {
    const { tag, connection, facts, typeParameter } = site;

    if (
      tag.type === "CallExpression" &&
      facts &&
      !facts.canCalleeTakeTypeArgument(facts.createRef(tag))
    ) {
      return this.checkCallTypes({ site, tag, facts, output, getComparableString });
    }

    const expected = this.resolveExpectedRowType(site, typeParameter?.params ?? []);

    if (expected instanceof UnresolvedTypeReference) {
      return [{ kind: "type-reference-skipped", node: expected.node }];
    }

    const hasAnnotation = Boolean(typeParameter);
    const isRowless = output === null && pluginTransform !== undefined && expected !== null;

    const matchesRow = (actual: ComparableType) => {
      return comparer.compare({ actual, expected, hasAnnotation }).kind === "equal";
    };

    if (isRowless && ROW_WILDCARDS.some(matchesRow)) {
      return [];
    }

    const canBeWider = !site.hasEveryVersion && expected !== null && output !== null;
    const row = canBeWider ? merger.widenColumns(output, expected) : output;

    const comparison = comparer.compare({
      actual: isRowless ? UNKNOWN_ROW : row,
      expected,
      hasAnnotation,
    });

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

  private checkCallTypes({
    site,
    tag,
    facts,
    output,
    getComparableString,
  }: CheckCallTypesOptions): CheckSqlFinding[] {
    const { connection, annotations } = site;
    const comparer = new AnnotationComparer(toCompareOptions(connection));

    const results = site.query?.typeCheck?.({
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
  ): TsType | null | UnresolvedTypeReference {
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

const UNKNOWN_ROW = { kind: "type", value: "unknown" } as const;

const ROW_WILDCARDS = [
  { kind: "type", value: "any" },
  { kind: "type", value: "never" },
] as const;

function resolvePluginTransform(site: QuerySite, statement: StatementKind): string | undefined {
  const { transform: tagTransform } = site.pluginCtx?.targetMatch || {};
  const transform = tagTransform ?? site.query?.transform ?? site.wrapperTransform;
  return typeof transform === "function" ? transform(statement) : transform;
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
    case "object":
      return {
        kind: "object",
        value: target.value.map(([key, value, optional]) => [key, toPluginTarget(value), optional]),
      };
  }
}
