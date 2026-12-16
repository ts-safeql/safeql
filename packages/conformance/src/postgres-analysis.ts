import type {
  BuiltinCall,
  Column,
  UnitOutcome,
  ResolvedCall,
  Nullability,
  JsonShape,
  SqlType,
} from "@ts-safeql/engine";
import type postgres from "postgres";
import type { ReservedSql, Sql, ThrowawayDatabaseHandle } from "./db.ts";
import {
  type TreeNode,
  type TreeValue,
  isTreeNode,
  listTreeNodes,
  parseNodeText,
} from "./node-text.ts";

export interface PostgresAnalysisReport {
  readonly statements: number;
  readonly cited: number;
  readonly unchecked: number;
  readonly builtin: readonly string[];
  readonly source: readonly string[];
  readonly outerJoin: readonly string[];
}

interface AnalyzedStatement {
  readonly id: string;
  readonly sql: string;
  readonly outcome: UnitOutcome;
}

interface StatementTree {
  readonly statement: AnalyzedStatement;
  readonly query: TreeNode;
}

const SHOW_PARSE_TREES =
  "set debug_print_parse = on; set debug_pretty_print = off; set client_min_messages = log";

const RESET_PARSE_TREES =
  "reset debug_print_parse; reset debug_pretty_print; reset client_min_messages";

export class PostgresAnalysisReader {
  private readonly db: ThrowawayDatabaseHandle;

  constructor(db: ThrowawayDatabaseHandle) {
    this.db = db;
  }

  async checkStatements(statements: readonly AnalyzedStatement[]): Promise<PostgresAnalysisReport> {
    const trees = await this.describeTrees(statements);
    const storedTables = await loadStoredTables(this.db.sql, trees);
    const checks = trees.map(checkBuiltins);
    const compared = checks.flatMap((check) => check.compared);

    return {
      statements: trees.length,
      cited: compared.length,
      unchecked: checks.reduce((sum, check) => sum + check.unchecked, 0),
      builtin: compared.filter((line) => line !== null),
      source: trees.flatMap((tree) => listSourceMismatches(tree, storedTables)),
      outerJoin: trees.flatMap(listOuterJoinMismatches),
    };
  }

  private describeTrees(statements: readonly AnalyzedStatement[]): Promise<StatementTree[]> {
    const notices: postgres.Notice[] = [];

    return this.db.runWithNoticeListener(
      (notice) => notices.push(notice),
      async () => {
        const connection = await this.db.sql.reserve();

        try {
          await connection.unsafe(SHOW_PARSE_TREES).simple();
          return await describeEach({ connection, statements, notices });
        } finally {
          await connection
            .unsafe(RESET_PARSE_TREES)
            .simple()
            .finally(() => connection.release());
        }
      },
    );
  }
}

interface DescribeEachOptions {
  readonly connection: ReservedSql;
  readonly statements: readonly AnalyzedStatement[];
  readonly notices: postgres.Notice[];
}

async function describeEach({ connection, statements, notices }: DescribeEachOptions) {
  const trees: StatementTree[] = [];

  for (const statement of statements) {
    notices.length = 0;

    const described = await connection
      .unsafe(statement.sql)
      .describe()
      .then(
        () => true,
        () => false,
      );

    const query = described ? findParseTree(notices) : null;

    if (query !== null && readNumber(query, "commandType") !== UTILITY_COMMAND) {
      trees.push({ statement, query });
    }
  }

  return trees;
}

const FIRST_USER_OID = 16384;
const SELECT_COMMAND = 1;
const UTILITY_COMMAND = 6;

async function loadStoredTables(
  sql: Sql,
  trees: readonly StatementTree[],
): Promise<ReadonlySet<number>> {
  const origins = trees.flatMap(({ query }) => {
    return listTreeNodes(query)
      .filter((node) => node.tag === "TARGETENTRY")
      .map((target) => readNumber(target, "resorigtbl"))
      .filter((table) => table > 0);
  });

  const rows = await sql<{ oid: string }[]>`
    select oid::int8 as oid from pg_class
    where oid = any(${[...new Set(origins)]}::oid[])
      and relkind in ('r', 'p', 'f') and not relhasrules
  `;

  return new Set(rows.map((row) => Number(row.oid)));
}

function findParseTree(notices: readonly postgres.Notice[]): TreeNode | null {
  const notice = notices.find((candidate) => candidate.message === "parse tree:");
  const detail = notice?.detail;
  const tree = typeof detail === "string" ? parseNodeText(detail) : null;
  return isTreeNode(tree) ? tree : null;
}

interface CitedBuiltin {
  readonly statement: AnalyzedStatement;
  readonly column: Column;
  readonly index: number;
  readonly builtin: BuiltinCall;
  readonly ids: readonly number[];
}

interface BuiltinChecks {
  readonly compared: readonly (string | null)[];
  readonly unchecked: number;
}

function checkBuiltins({ statement, query }: StatementTree): BuiltinChecks {
  const byLocation = Map.groupBy(listTreeNodes(query), (node) => readNumber(node, "location"));

  const cited = listOutputPairs(statement, query).flatMap(({ column, index }) => {
    const builtins = [...listProofCalls(column.nullability), ...listTypeCalls(column.type)];

    return builtins.map((builtin) => {
      const ids = (byLocation.get(builtin.location) ?? []).flatMap(readCallIds);
      return { statement, column, index, builtin, ids };
    });
  });

  const proofs = cited.filter(({ builtin, ids }) => builtin.id !== null || ids.length > 0);

  const calls = statement.outcome.kind === "ok" ? statement.outcome.analysis.calls : [];

  const resolved = calls.map((call) => {
    const nodes = byLocation.get(call.location) ?? [];
    return describeCallMismatch({ statement, call, nodes });
  });

  return {
    compared: [...proofs.map(describeBuiltinMismatch), ...resolved],
    unchecked: cited.length - proofs.length,
  };
}

function listProofCalls(nullability: Nullability): readonly BuiltinCall[] {
  return nullability.kind === "nonnull" && "builtins" in nullability.proof
    ? nullability.proof.builtins
    : [];
}

function listTypeCalls(type: SqlType | JsonShape): readonly BuiltinCall[] {
  switch (type.kind) {
    case "json":
      return type.shape ? listTypeCalls(type.shape) : [];
    case "object":
      return type.fields.flatMap((field) => {
        return [...listProofCalls(field.nullability), ...listTypeCalls(field.shape)];
      });
    case "array":
      return [...listProofCalls(type.elements), ...listTypeCalls(type.element)];
    case "union":
      return type.members.flatMap(listTypeCalls);
    default:
      return [];
  }
}

type CallComparison = {
  statement: AnalyzedStatement;
  call: ResolvedCall;
  nodes: readonly TreeNode[];
};

function describeCallMismatch({ statement, call, nodes }: CallComparison) {
  if (nodes.some((node) => isMatchingCall(node, call))) {
    return null;
  }

  const picked = nodes.flatMap((node) => readCallIds(node).map((id) => `${node.tag} ${id}`));
  const near = describeNear(statement.sql, call.location);
  const level = call.levelsUp === undefined ? "" : ` at level ${call.levelsUp}`;
  return `${statement.id}: expected ${call.kind} ${call.id ?? "built-in"}${level} at ${near}, Postgres picks ${picked.join(", ") || "no call"}`;
}

function isMatchingCall(node: TreeNode, call: ResolvedCall): boolean {
  const matches = readCallIds(node).some((id) => {
    return call.id === null ? id > 0 && id < FIRST_USER_OID : call.id === id;
  });

  if (!matches) {
    return false;
  }

  switch (call.kind) {
    case "json":
      return node.tag === "FUNCEXPR";
    case "aggregate":
      return (
        node.tag === "AGGREF" &&
        (call.levelsUp === undefined || call.levelsUp === readNumber(node, "agglevelsup"))
      );
    case "window":
    case "window-aggregate":
      return (
        node.tag === "WINDOWFUNC" &&
        node.fields.get("winagg") === (call.kind === "window-aggregate")
      );
  }
}

function describeBuiltinMismatch(cited: CitedBuiltin): string | null {
  const { statement, column, index, builtin, ids } = cited;
  const user = ids.find((id) => id >= FIRST_USER_OID);
  const agrees = builtin.id === null ? user === undefined : ids.includes(builtin.id);

  if (agrees) {
    return null;
  }

  const picked = ids.length === 0 ? "no call" : ids.join(", ");
  const claim = builtin.id === null ? "a built-in" : `built-in ${builtin.id}`;
  const near = describeNear(statement.sql, builtin.location);

  return `${statement.id}: column ${index + 1} (${column.name}) cites ${claim} at ${near}, Postgres picks ${picked}`;
}

function readCallIds(node: TreeNode): number[] {
  switch (node.tag) {
    case "FUNCEXPR":
      return [readNumber(node, "funcid")];
    case "AGGREF":
      return [readNumber(node, "aggfnoid")];
    case "WINDOWFUNC":
      return [readNumber(node, "winfnoid")];
    case "OPEXPR":
    case "DISTINCTEXPR":
    case "NULLIFEXPR":
    case "SCALARARRAYOPEXPR":
      return [readNumber(node, "opno")];
    case "ARRAYEXPR":
      return toList(node.fields.get("elements"))
        .filter(isTreeNode)
        .filter((element) => readNumber(element, "location") === -1)
        .flatMap(readCallIds);
    case "ARRAYCOERCEEXPR":
      return listTreeNodes(node.fields.get("elemexpr")).flatMap(readCallIds);
    default:
      return [];
  }
}

function listSourceMismatches(
  { statement, query }: StatementTree,
  storedTables: ReadonlySet<number>,
): string[] {
  return listOutputPairs(statement, query).flatMap(({ column, target, index }) => {
    const { nullability } = column;

    if (nullability.kind !== "nonnull" || nullability.proof.kind !== "catalog-not-null") {
      return [];
    }

    const table = readNumber(target, "resorigtbl");
    const position = readNumber(target, "resorigcol");
    const { proof } = nullability;

    if (!storedTables.has(table) || (proof.table === table && proof.column === position)) {
      return [];
    }

    return [
      `${statement.id}: column ${index + 1} (${column.name}) cites ${proof.table}.${proof.column}, Postgres reads ${table}.${position}`,
    ];
  });
}

function listOuterJoinMismatches({ statement, query }: StatementTree): string[] {
  return listOutputPairs(statement, query).flatMap(({ column, target, index }) => {
    const { nullability } = column;
    const variable = unwrapRelabel(target.fields.get("expr"));

    if (nullability.kind !== "nonnull" || nullability.proof.kind === "narrowed") {
      return [];
    }

    if (variable?.tag !== "VAR" || readNumber(variable, "varlevelsup") !== 0) {
      return [];
    }

    const nulling = readNumberList(variable, "varnullingrels");

    if (nulling.length === 0) {
      return [];
    }

    return [
      `${statement.id}: column ${index + 1} (${column.name}) is non-null by ${describeProof(column)}, Postgres lets range ${nulling.join(", ")} null it`,
    ];
  });
}

interface OutputPair {
  readonly column: Column;
  readonly target: TreeNode;
  readonly index: number;
}

function listOutputPairs(statement: AnalyzedStatement, query: TreeNode): OutputPair[] {
  const { outcome } = statement;
  const columns = outcome.kind === "ok" ? (outcome.analysis.columns ?? []) : [];

  const field =
    readNumber(query, "commandType") === SELECT_COMMAND ? "targetList" : "returningList";

  const targets = toList(query.fields.get(field))
    .filter(isTreeNode)
    .filter((target) => target.fields.get("resjunk") !== true);

  if (targets.length !== columns.length) {
    return [];
  }

  return columns.map((column, index) => ({ column, target: targets[index], index }));
}

function describeProof({ nullability }: Column): string {
  if (nullability.kind !== "nonnull") {
    return nullability.kind;
  }

  const { proof } = nullability;
  return "rule" in proof ? proof.rule : proof.kind;
}

function unwrapRelabel(value: TreeValue | undefined): TreeNode | null {
  if (!isTreeNode(value)) {
    return null;
  }

  return value.tag === "RELABELTYPE" ? unwrapRelabel(value.fields.get("arg")) : value;
}

function describeNear(sql: string, location: number): string {
  const text = Buffer.from(sql).subarray(location).toString().replace(/\s+/g, " ");
  return `${location} "${text.slice(0, 24)}"`;
}

function readNumber(node: TreeNode, field: string): number {
  const value = node.fields.get(field);
  return typeof value === "number" ? value : -1;
}

function readNumberList(node: TreeNode, field: string): number[] {
  return toList(node.fields.get(field)).filter((value) => typeof value === "number");
}

function toList(value: TreeValue | undefined): readonly TreeValue[] {
  return Array.isArray(value) ? value : [];
}
