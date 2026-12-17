import type { TSESLint, TSESTree } from "@typescript-eslint/utils";

import type {
  QuerySourceMapEntry,
  ResolvedQuery,
  ResolvedQueryTypeCheckContext,
  SafeQLPlugin,
  ResolveQueryContext,
  QueryNodeSelector,
  PluginTypeFacts,
} from "../src/index";

const _types: PluginTypeFacts = {
  getTypeText: () => "string",
  getApparentTypeText: () => "String",
  listPropertyNames: () => [],
  listBaseTypeNames: () => [],
  getArrayElementTypeText: () => null,
  listTupleElementTypeTexts: () => null,
  isImportedFrom: () => false,
  resolveInitializer: () => null,
  listDeclarations: () => [],
  isReassignable: () => false,
  listTypeNamesFrom: () => [],
  getStaticValue: () => ({ unresolved: true }),
};

const _sourcemap: QuerySourceMapEntry = {
  original: {
    start: 0,
    end: 4,
    text: "SELECT",
  },
  generated: {
    start: 0,
    end: 4,
    text: "SELECT",
  },
};

const sampleResolvedQuery: ResolvedQuery = {
  kind: "sql",
  text: "SELECT id FROM users",
  sourcemaps: [_sourcemap],
};

const _assertResolvedQueryType: ResolvedQuery = sampleResolvedQuery;

const _queryKinds: QueryNodeSelector[] = [
  { kind: "TaggedTemplateExpression" },
  { kind: "CallExpression" },
  { kind: "CallExpression", callee: { property: { nameIn: ["execute"] } } },
];

const _queryContext: ResolveQueryContext = {
  node: {} as TSESTree.CallExpression,
  precedingSQL: "SELECT * FROM users",
  types: _types,
  unstable_typescript: null,
};

const _testPlugin: SafeQLPlugin = {
  name: "test-plugin",
  queryNodeKinds: _queryKinds,
  resolveQuery(context: ResolveQueryContext): ResolvedQuery | "skip" {
    void context;
    return sampleResolvedQuery;
  },
};

const _typeCheckContext: ResolvedQueryTypeCheckContext = {
  terminal: {} as ResolvedQueryTypeCheckContext["terminal"],
  output: null,
  types: _types,
  sourceCode: {} as TSESLint.SourceCode,
  getComparableString: () => "string",
  resolveExpectedType: () => null,
};

void _assertResolvedQueryType;
void _typeCheckContext;
void _queryContext;
void _testPlugin;
