import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import parser, { createProgram } from "@typescript-eslint/parser";
import { TSESLint, type TSESTree } from "@typescript-eslint/utils";
import {
  ast as pluginAst,
  PluginContextBuilder,
  type PluginResolvedTarget,
} from "@ts-safeql/plugin-utils";
import { createZodAnnotator } from "../src/index";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGE_TSCONFIG = path.join(PACKAGE_ROOT, "tsconfig.json");

export type RunParams = {
  input: string;
  output: PluginResolvedTarget;
  imports?: string[];
  declarations?: string[];
  schemaArgIndex?: number;
};

const DEFAULT_IMPORTS = ['import { z } from "zod";'];

const DEFAULT_DECLARATIONS = [
  `declare function query(...args: unknown[]): (
    strings: TemplateStringsArray,
    ...values: unknown[]
  ) => unknown;`,
];

export class AnnotatorTestDriver {
  private readonly tmpDir: string;
  private readonly testFilePath: string;
  private readonly tsconfigPath: string;

  constructor() {
    this.tmpDir = path.join(PACKAGE_ROOT, ".test-tmp");
    fs.mkdirSync(this.tmpDir, { recursive: true });
    this.testFilePath = path.join(this.tmpDir, "test.ts");
    this.tsconfigPath = path.join(this.tmpDir, "tsconfig.json");

    this.writeTsconfigExtendingPackageTsconfig();
    this.symlinkPackageNodeModules();
  }

  private writeTsconfigExtendingPackageTsconfig() {
    fs.writeFileSync(
      this.tsconfigPath,
      JSON.stringify(
        {
          extends: path.relative(this.tmpDir, PACKAGE_TSCONFIG),
          compilerOptions: {
            noEmit: true,
            incremental: false,
            tsBuildInfoFile: "./.tsbuildinfo",
          },
          include: ["./test.ts"],
        },
        null,
        2,
      ),
    );
  }

  private symlinkPackageNodeModules() {
    const srcNodeModules = path.join(PACKAGE_ROOT, "node_modules");
    const dstNodeModules = path.join(this.tmpDir, "node_modules");
    if (fs.existsSync(srcNodeModules) && !fs.existsSync(dstNodeModules)) {
      fs.symlinkSync(srcNodeModules, dstNodeModules);
    }
  }

  run(params: RunParams) {
    const source = this.buildSource(params);
    fs.writeFileSync(this.testFilePath, source);

    const program = createProgram(this.tsconfigPath, PACKAGE_ROOT);

    const { ast, services } = parser.parseForESLint(source, {
      filePath: this.testFilePath,
      programs: [program],
      loc: true,
      range: true,
      comment: true,
      jsxPragma: null,
    });

    if (services.program === null) {
      throw new Error("Expected TypeScript checker to be available");
    }

    const node = pluginAst.estree.listDescendants(ast).find(isTaggedTemplate);

    if (!node) {
      throw new Error("Expected a tagged template expression in the test source");
    }

    const annotator = createZodAnnotator({ schemaArgIndex: params.schemaArgIndex });

    return annotator({
      ...new PluginContextBuilder(services).buildTargetContext(node),
      node,
      output: params.output,
      sourceCode: new TSESLint.SourceCode(source, ast),
      getComparableString: (target) => JSON.stringify(target),
    });
  }

  private buildSource(params: RunParams) {
    return [
      ...DEFAULT_IMPORTS,
      ...(params.imports ?? []),
      ...DEFAULT_DECLARATIONS,
      ...(params.declarations ?? []),
      params.input,
    ].join("\n\n");
  }

  teardown() {
    fs.rmSync(this.tmpDir, { recursive: true, force: true });
  }
}

function isTaggedTemplate(node: TSESTree.Node): node is TSESTree.TaggedTemplateExpression {
  return node.type === "TaggedTemplateExpression";
}
