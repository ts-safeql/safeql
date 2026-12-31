import { analyze } from "@typescript-eslint/scope-manager";
import { astConverter } from "@typescript-eslint/typescript-estree/use-at-your-own-risk";
import type { ParserServicesWithTypeInformation, TSESTree } from "@typescript-eslint/utils";
import type { Linter } from "eslint";
import { visitorKeys } from "@typescript-eslint/visitor-keys";
import type ts from "typescript";

const parseSettings = {
  allowInvalidAST: false,
  comment: true,
  errorOnUnknownASTType: false,
  loc: true,
  range: true,
  tokens: true,
};

/** Gives ESLint the files of a TypeScript program, as `@typescript-eslint/parser` does in Node.js. */
export function createProgramParser(
  program: ts.Program,
  unannotated: readonly ts.TaggedTemplateExpression[],
): Linter.Parser {
  return {
    parseForESLint(_code, { filePath }: { filePath: string }) {
      const sourceFile = program.getSourceFile(filePath)!;
      const settings = parseSettings as unknown as Parameters<typeof astConverter>[1];
      const { estree, astMaps } = astConverter(sourceFile, settings, true);

      for (const tag of unannotated) {
        const node: TSESTree.Node = astMaps.tsNodeToESTreeNodeMap.get(tag);

        if (node.type === "TaggedTemplateExpression") {
          node.typeArguments = undefined;
        }
      }

      const checker = program.getTypeChecker();
      const toTsNode = (node: TSESTree.Node) => astMaps.esTreeNodeToTSNodeMap.get(node);

      const services: Partial<ParserServicesWithTypeInformation> = {
        ...astMaps,
        program,
        getSymbolAtLocation: (node) => checker.getSymbolAtLocation(toTsNode(node)),
        getTypeAtLocation: (node) => checker.getTypeAtLocation(toTsNode(node)),
      };

      return {
        ast: { ...estree, sourceType: "module" } as never,
        services,
        scopeManager: analyze(estree, { sourceType: "module" }) as never,
        visitorKeys: visitorKeys as Record<string, string[]>,
      };
    },
  };
}
