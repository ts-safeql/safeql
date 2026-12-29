import fs from "fs";
import os from "os";
import path from "path";
import parser from "@typescript-eslint/parser";
import type { TSESTree } from "@typescript-eslint/utils";
import type * as ts from "typescript";
import { estree } from "./ast-estree";
import { matchesQueryNodeSelector, type SafeQLPlugin } from "./index";
import { TS } from "./ts";
import { PluginContextBuilder } from "./typefacts-ts";

export interface PluginTestDriverOptions {
  plugin: SafeQLPlugin;
  projectDir: string;
}

export type ToSQLResult = { sql: string } | { skipped: true };

const INSTALLED_PACKAGE = /[\\/]node_modules[\\/]/;

export class PluginTestDriver {
  private static readonly installedFiles = new Map<string, ts.SourceFile | undefined>();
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
    const filePath = path.join(this.tmpDir, `test-${this.parseCount++}.ts`);
    fs.writeFileSync(filePath, source);

    return parser.parseForESLint(source, {
      filePath,
      programs: [this.createProgram(filePath)],
      loc: true,
      range: true,
      comment: false,
      jsxPragma: null,
    });
  }

  /** Reads the types of installed packages once, because they make up most of a program. */
  private createProgram(filePath: string): ts.Program {
    const { installedFiles } = PluginTestDriver;

    const options: ts.CompilerOptions = {
      strict: true,
      target: TS.ScriptTarget.ES2022,
      module: TS.ModuleKind.ES2022,
      moduleResolution: TS.ModuleResolutionKind.Bundler,
      esModuleInterop: true,
      skipLibCheck: true,
    };

    const host = TS.createCompilerHost(options, true);
    const { getSourceFile } = host;
    host.getCurrentDirectory = () => this.tmpDir;

    host.getSourceFile = (fileName, ...rest) => {
      if (!INSTALLED_PACKAGE.test(fileName)) {
        return getSourceFile(fileName, ...rest);
      }

      if (!installedFiles.has(fileName)) {
        installedFiles.set(fileName, getSourceFile(fileName, ...rest));
      }

      return installedFiles.get(fileName);
    };

    return TS.createProgram([filePath], options, host);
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
