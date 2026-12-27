import fs from "fs";
import os from "os";
import path from "path";
import parser from "@typescript-eslint/parser";
import type { TSESTree } from "@typescript-eslint/utils";
import { estree } from "./ast-estree";
import { matchesQueryNodeSelector, type SafeQLPlugin } from "./index";
import { PluginContextBuilder } from "./typefacts-ts";

export interface PluginTestDriverOptions {
  plugin: SafeQLPlugin;
  projectDir: string;
}

export type ToSQLResult = { sql: string } | { skipped: true };

export class PluginTestDriver {
  private readonly plugin: SafeQLPlugin;
  private readonly tmpDir: string;
  private parseCount = 0;

  constructor(options: PluginTestDriverOptions) {
    this.plugin = options.plugin;

    this.tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "safeql-hook-test-"));

    const srcNodeModules = path.join(options.projectDir, "node_modules");
    const dstNodeModules = path.join(this.tmpDir, "node_modules");
    if (fs.existsSync(srcNodeModules) && !fs.existsSync(dstNodeModules)) {
      fs.symlinkSync(srcNodeModules, dstNodeModules);
    }
  }

  private parse(source: string): ReturnType<typeof parser.parseForESLint> {
    const id = this.parseCount++;
    const fileName = `test-${id}.ts`;
    const filePath = path.join(this.tmpDir, fileName);
    const tsconfigPath = path.join(this.tmpDir, `tsconfig-${id}.json`);

    fs.writeFileSync(filePath, source);
    fs.writeFileSync(
      tsconfigPath,
      JSON.stringify({
        compilerOptions: {
          strict: true,
          target: "ES2022",
          module: "ES2022",
          moduleResolution: "bundler",
          esModuleInterop: true,
          skipLibCheck: true,
        },
        include: [fileName],
      }),
    );

    parser.clearCaches();

    return parser.parseForESLint(source, {
      filePath,
      project: tsconfigPath,
      loc: true,
      range: true,
      comment: false,
      jsxPragma: null,
    });
  }

  toSQL(source: string): ToSQLResult {
    const { ast, services } = this.parse(source);

    setParentPointers(ast);

    const allTemplates = estree
      .listDescendants(ast)
      .filter((node): node is TSESTree.TaggedTemplateExpression => {
        return node.type === "TaggedTemplateExpression";
      });

    if (allTemplates.length === 0) {
      throw new Error("No TaggedTemplateExpression found in source");
    }

    if (services.program === null) {
      return { skipped: true };
    }

    const contexts = new PluginContextBuilder(services);
    let taggedTemplate: TSESTree.TaggedTemplateExpression | undefined;
    if (this.plugin.onTarget) {
      for (const t of allTemplates) {
        const result = this.plugin.onTarget({ node: t, context: contexts.buildTargetContext(t) });

        if (result !== undefined && result !== false) {
          taggedTemplate = t;
        }
      }
    }

    if (!taggedTemplate) {
      return { skipped: true };
    }

    return { sql: this.buildSQL(taggedTemplate, contexts) };
  }

  toBuilderSQL(source: string): ToSQLResult {
    const { ast, services } = this.parse(source);

    setParentPointers(ast);

    if (services.program === null || !this.plugin.resolveQuery) {
      return { skipped: true };
    }

    const terminal = estree.listDescendants(ast).find((node): node is TSESTree.CallExpression => {
      return node.type === "CallExpression" && this.isTerminalCallExpression(node);
    });

    if (!terminal) {
      throw new Error("No terminal builder CallExpression found in source");
    }

    const contexts = new PluginContextBuilder(services);
    const result = this.plugin.resolveQuery(contexts.buildResolveQueryContext(terminal));

    if (result === "skip") {
      return { skipped: true };
    }

    const text = result.kind === "text" ? contexts.types.getStaticValue(result.node) : result.text;
    return typeof text === "string" ? { sql: text } : { skipped: true };
  }

  private isTerminalCallExpression(node: TSESTree.CallExpression): boolean {
    return (this.plugin.queryNodeKinds ?? []).some((selector) =>
      matchesQueryNodeSelector(node, selector),
    );
  }

  private buildSQL(
    template: TSESTree.TaggedTemplateExpression,
    contexts: PluginContextBuilder,
  ): string {
    const { quasis, expressions } = template.quasi;
    let sql = "";

    for (let i = 0; i < quasis.length; i++) {
      sql += quasis[i].value.raw;

      if (i >= expressions.length) continue;

      const expr = expressions[i];

      const context = contexts.buildExpressionContext(expr, sql);
      const result = this.plugin.onExpression?.({ node: expr, context });

      if (typeof result === "string") {
        sql += result;
      } else if (typeof result === "object") {
        sql += result.sql;
      } else if (result === false) {
        sql += "/* skipped */";
      } else {
        sql += `$${i + 1}`;
      }
    }

    return sql;
  }

  teardown(): void {
    fs.rmSync(this.tmpDir, { recursive: true, force: true });
  }
}

function setParentPointers(node: TSESTree.Node, parent?: TSESTree.Node): void {
  if (parent) {
    node.parent = parent;
  }

  for (const child of estree.listChildren(node)) {
    setParentPointers(child, node);
  }
}
