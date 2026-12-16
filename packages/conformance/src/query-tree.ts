import type postgres from "postgres";
import type { ColumnOrigin } from "@ts-safeql/engine";
import type { ReservedSql, ThrowawayDatabaseHandle } from "./db.ts";
import { type TreeNode, type TreeValue, isTreeNode, parseNodeText } from "./node-text.ts";

const SHOW_PARSE_TREES =
  "set debug_print_parse = on; set debug_pretty_print = off; set client_min_messages = log";

const RESET_PARSE_TREES =
  "reset debug_print_parse; reset debug_pretty_print; reset client_min_messages";

interface DescribeEachOptions {
  readonly connection: ReservedSql;
  readonly statements: readonly { readonly sql: string }[];
  readonly notices: postgres.Notice[];
}

export class QueryTreeReader {
  private readonly db: ThrowawayDatabaseHandle;

  constructor(db: ThrowawayDatabaseHandle) {
    this.db = db;
  }

  loadQueryTrees(statements: readonly { readonly sql: string }[]): Promise<(TreeNode | null)[]> {
    const notices: postgres.Notice[] = [];

    return this.db.runWithNoticeListener(
      (notice) => notices.push(notice),
      async () => {
        const connection = await this.db.sql.reserve();

        try {
          await connection.unsafe(SHOW_PARSE_TREES).simple();
          return await this.describeEach({ connection, statements, notices });
        } finally {
          await connection
            .unsafe(RESET_PARSE_TREES)
            .simple()
            .finally(() => connection.release());
        }
      },
    );
  }

  private async describeEach({ connection, statements, notices }: DescribeEachOptions) {
    const trees: (TreeNode | null)[] = [];

    for (const statement of statements) {
      notices.length = 0;

      const described = await connection
        .unsafe(statement.sql)
        .describe()
        .then(
          () => true,
          () => false,
        );

      trees.push(described ? findQueryTree(notices) : null);
    }

    return trees;
  }
}

const SELECT_COMMAND = 1;
const UTILITY_COMMAND = 6;

function findQueryTree(notices: readonly postgres.Notice[]): TreeNode | null {
  const notice = notices.find((candidate) => candidate.message === "parse tree:");
  const detail = notice?.detail;
  const tree = typeof detail === "string" ? parseNodeText(detail) : null;
  return isTreeNode(tree) && readNumber(tree, "commandType") !== UTILITY_COMMAND ? tree : null;
}

export function listOutputTargets(query: TreeNode): TreeNode[] {
  const isSelect = readNumber(query, "commandType") === SELECT_COMMAND;
  return toList(query.fields.get(isSelect ? "targetList" : "returningList")).filter(isTreeNode);
}

interface LocatedOrigin {
  readonly location: number;
  readonly depth: number;
  readonly origin: ColumnOrigin;
}

export function listVariableOrigins(query: TreeNode): LocatedOrigin[] {
  return collectOrigins(query, []);
}

function collectOrigins(value: TreeValue | undefined, outer: readonly TreeNode[]): LocatedOrigin[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectOrigins(item, outer));
  }

  if (!isTreeNode(value)) {
    return [];
  }

  if (value.tag === "VAR") {
    const located = {
      location: readNumber(value, "location"),
      depth: outer.length,
      origin: resolveOrigin(value, outer),
    };

    return located.location < 0 ? [] : [located];
  }

  const queries = value.tag === "QUERY" ? [value, ...outer] : outer;
  return [...value.fields.values()].flatMap((field) => collectOrigins(field, queries));
}

const COMPUTED: ColumnOrigin = { table: 0, column: 0 };

const RELATION_ENTRY = 0;
const SUBQUERY_ENTRY = 1;
const WITH_QUERY_ENTRY = 6;
const GROUP_ENTRY = 9;

function resolveOrigin(variable: TreeNode, queries: readonly TreeNode[]): ColumnOrigin {
  const visible = queries.slice(readNumber(variable, "varlevelsup"));
  const [query] = visible;
  const column = readNumber(variable, "varattno");
  const entry = toList(query?.fields.get("rtable"))[readNumber(variable, "varno") - 1];

  if (!isTreeNode(entry)) {
    return COMPUTED;
  }

  switch (readNumber(entry, "rtekind")) {
    case RELATION_ENTRY:
      return { table: readNumber(entry, "relid"), column };
    case SUBQUERY_ENTRY:
      return readTargetOrigin(entry.fields.get("subquery"), column);
    case WITH_QUERY_ENTRY:
      return readTargetOrigin(findWithQuery(entry, visible), column);
    case GROUP_ENTRY: {
      const grouped = toList(entry.fields.get("groupexprs"))[column - 1];
      const isVariable = isTreeNode(grouped) && grouped.tag === "VAR";
      return isVariable ? resolveOrigin(grouped, visible) : COMPUTED;
    }
    default:
      return COMPUTED;
  }
}

function findWithQuery(entry: TreeNode, queries: readonly TreeNode[]): TreeValue | undefined {
  if (entry.fields.get("self_reference") === true) {
    return undefined;
  }

  const owner = queries[readNumber(entry, "ctelevelsup")];

  return toList(owner?.fields.get("cteList"))
    .filter(isTreeNode)
    .find((cte) => cte.fields.get("ctename") === entry.fields.get("ctename"))
    ?.fields.get("ctequery");
}

function readTargetOrigin(query: TreeValue | undefined, column: number): ColumnOrigin {
  const target = isTreeNode(query) ? listOutputTargets(query)[column - 1] : undefined;

  return target === undefined
    ? COMPUTED
    : { table: readNumber(target, "resorigtbl"), column: readNumber(target, "resorigcol") };
}

export function readNumber(node: TreeNode, field: string): number {
  const value = node.fields.get(field);
  return typeof value === "number" ? value : -1;
}

export function toList(value: TreeValue | undefined): readonly TreeValue[] {
  return Array.isArray(value) ? value : [];
}
