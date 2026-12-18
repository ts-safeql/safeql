export type JsonValue =
  string | number | boolean | null | undefined | JsonValue[] | { [key: string]: JsonValue };

type JsonObject = Record<string, JsonValue>;

interface TreeDifference {
  readonly reason: string;
  readonly key: string;
  readonly edit: (parent: JsonObject, value: JsonObject) => boolean;
}

export const TREE_DIFFERENCES: readonly TreeDifference[] = [
  {
    reason: "PostgreSQL 19 records where each index column starts",
    key: "IndexElem",
    edit: (_, node) => deleteFields(node, ["location"]),
  },
  {
    reason: `PostgreSQL 19 gives ON CONFLICT a lock strength for DO SELECT … FOR UPDATE, LCS_NONE otherwise`,
    key: "onConflictClause",
    edit: (_, node) => node.lockStrength === "LCS_NONE" && deleteFields(node, ["lockStrength"]),
  },
  {
    reason: `PostgreSQL 19 records the keywords a FETCH or MOVE used and where it starts, and
      libpg-query's WebAssembly build has a 32-bit long, so FETCH ALL counts fewer rows`,
    key: "FetchStmt",
    edit: (_, node) => {
      if (node.howMany === FETCH_ALL) {
        node.howMany = WEB_ASSEMBLY_FETCH_ALL;
      }

      return deleteFields(node, ["direction_keyword", "location"]);
    },
  },
  {
    reason: "PostgreSQL 19 names ALTER DOMAIN subcommands with an enum instead of a letter",
    key: "AlterDomainStmt",
    edit: (_, node) => {
      node.subtype = ALTER_DOMAIN_LETTERS[node.subtype as string];
      return true;
    },
  },
  {
    reason: `PostgreSQL 19 splits ALTER SUBSCRIPTION … REFRESH into REFRESH PUBLICATION and REFRESH SEQUENCES`,
    key: "AlterSubscriptionStmt",
    edit: (_, node) => {
      if (node.kind !== "ALTER_SUBSCRIPTION_REFRESH_PUBLICATION") {
        return false;
      }

      node.kind = "ALTER_SUBSCRIPTION_REFRESH";
      return true;
    },
  },
  {
    reason: "PostgreSQL 19 reads CLUSTER as a form of REPACK",
    key: "RepackStmt",
    edit: (parent, node) => {
      if (node.command !== "REPACK_COMMAND_CLUSTER") {
        return false;
      }

      const relation = (node.relation as JsonObject | undefined)?.relation;
      delete parent.RepackStmt;

      parent.ClusterStmt = removeUndefined({
        relation,
        indexname: node.indexname,
        params: node.params,
      });

      return true;
    },
  },
];

export function toLibpgQueryShape(tree: JsonValue, used: Set<string>): JsonValue {
  if (Array.isArray(tree)) {
    for (const item of tree) toLibpgQueryShape(item, used);
  } else if (typeof tree === "object" && tree !== null) {
    for (const [key, value] of Object.entries(tree)) {
      const difference = TREE_DIFFERENCES.find((entry) => entry.key === key);
      const node = Array.isArray(value) || typeof value !== "object" ? null : value;

      if (difference !== undefined && node !== null && difference.edit(tree, node)) {
        used.add(difference.reason);
      }

      toLibpgQueryShape(value, used);
    }
  }

  return tree;
}

const FETCH_ALL = Number(2n ** 63n - 1n);
const WEB_ASSEMBLY_FETCH_ALL = 2 ** 31 - 1;

const ALTER_DOMAIN_LETTERS: Readonly<Record<string, string>> = {
  AD_AlterDefault: "T",
  AD_DropNotNull: "N",
  AD_SetNotNull: "O",
  AD_AddConstraint: "C",
  AD_DropConstraint: "X",
  AD_ValidateConstraint: "V",
};

function deleteFields(node: JsonObject, fields: readonly string[]): boolean {
  const present = fields.filter((field) => field in node);
  for (const field of present) delete node[field];
  return present.length > 0;
}

function removeUndefined(node: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(node).filter(([, value]) => value !== undefined));
}
