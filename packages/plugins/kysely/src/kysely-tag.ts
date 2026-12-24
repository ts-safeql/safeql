import type { TSESTree } from "@typescript-eslint/utils";
import { ast, type PluginTypeFacts } from "@ts-safeql/plugin-utils";

export function isKyselyTag(node: TSESTree.Expression, types: PluginTypeFacts): boolean {
  const root = ast.estree.getRootIdentifier({ node });
  return root !== undefined && types.isImportedFrom({ node: root, moduleName: "kysely" });
}
