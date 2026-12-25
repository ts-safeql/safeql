import { ast, typescript } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import { kyselyRuntime } from "./builder-runtime";

type KyselyHelperCall = { name: string; args: readonly ts.Expression[] };

export class BoundValue {
  constructor(readonly node: ts.Expression) {}
}

export class SqlFragmentReader {
  private readonly checker: ts.TypeChecker;
  private readonly symbols: ast.TypeScriptSymbolResolver;
  private readonly runtime = kyselyRuntime;

  constructor(checker: ts.TypeChecker) {
    this.checker = checker;
    this.symbols = new ast.TypeScriptSymbolResolver(checker);
  }

  isSqlTag(node: ts.Node): node is ts.TaggedTemplateExpression {
    return typescript.isTaggedTemplateExpression(node) && this.isImportedFromKysely(node.tag);
  }

  read(expression: ts.Expression): unknown {
    return this.readInterpolation(expression, new Set());
  }

  readRuntimeValue(node: ts.Expression): unknown {
    const isKyselyExpression = this.listTypeMembers(node).some((type) => {
      return type.getProperty("toOperationNode") !== undefined;
    });

    return isKyselyExpression ? ast.UNRESOLVED : new BoundValue(node);
  }

  findConstant(identifier: ts.Identifier): ts.Expression | undefined {
    const initializer = this.symbols.findInitializer(identifier);
    const flags = initializer && typescript.getCombinedNodeFlags(initializer.parent);

    return flags && flags & typescript.NodeFlags.Const ? initializer : undefined;
  }

  listTypeMembers(node: ts.Expression): readonly ts.Type[] {
    const type = this.checker.getApparentType(this.checker.getTypeAtLocation(node));
    return type.isUnion() ? type.types : [type];
  }

  private readInterpolation(
    expression: ts.Expression,
    openVariables: ReadonlySet<ts.Symbol>,
  ): unknown {
    const u = this.symbols.unwrap(expression);

    if (this.isSqlTag(u)) {
      return this.readTemplate(u.template, openVariables);
    }

    const helperCall = this.findHelperCall(u);

    if (helperCall !== undefined) {
      return this.readHelperCall(helperCall, openVariables);
    }

    if (typescript.isIdentifier(u)) {
      const value = this.readVariable(u, openVariables);
      return value instanceof BoundValue ? new BoundValue(expression) : value;
    }

    return this.readRuntimeValue(expression);
  }

  private readTemplate(
    template: ts.TemplateLiteral,
    openVariables: ReadonlySet<ts.Symbol>,
  ): unknown {
    if (typescript.isNoSubstitutionTemplateLiteral(template)) {
      return this.runtime.applySqlTag([template.text], []);
    }

    const spans = template.templateSpans;

    const values = evaluateEach(
      spans.map((span) => span.expression),
      (expression) => this.readInterpolation(expression, openVariables),
    );

    if (values === ast.UNRESOLVED) {
      return values;
    }

    return this.runtime.applySqlTag(
      [template.head.text, ...spans.map((span) => span.literal.text)],
      values,
    );
  }

  private readVariable(identifier: ts.Identifier, openVariables: ReadonlySet<ts.Symbol>): unknown {
    const symbol = this.checker.getSymbolAtLocation(identifier);
    const initializer = this.findConstant(identifier);

    if (symbol === undefined || initializer === undefined || openVariables.has(symbol)) {
      return this.readRuntimeValue(identifier);
    }

    return this.readInterpolation(initializer, new Set(openVariables).add(symbol));
  }

  private readHelperCall(
    { name, args }: KyselyHelperCall,
    openVariables: ReadonlySet<ts.Symbol>,
  ): unknown {
    if (name === "val" || name === "value") {
      const [value] = args;
      return this.runtime.applySqlHelper(name, [new BoundValue(value)]);
    }

    const values = evaluateEach(args, (arg) => this.readHelperArgument(arg, openVariables));
    return values === ast.UNRESOLVED ? values : this.runtime.applySqlHelper(name, values);
  }

  private readHelperArgument(arg: ts.Expression, openVariables: ReadonlySet<ts.Symbol>): unknown {
    const u = this.symbols.unwrap(arg);
    const helperCall = this.findHelperCall(u);

    if (this.isSqlTag(u)) {
      return this.readTemplate(u.template, openVariables);
    }

    if (helperCall !== undefined) {
      return this.readHelperCall(helperCall, openVariables);
    }

    const value = typescript.isArrayLiteralExpression(u)
      ? evaluateEach(u.elements, (element) => this.readHelperArgument(element, openVariables))
      : this.symbols.getStaticValue(u);

    return Array.isArray(value) && value.length === 0 ? ast.UNRESOLVED : value;
  }

  private findHelperCall(node: ts.Node): KyselyHelperCall | undefined {
    if (
      !typescript.isCallExpression(node) ||
      !typescript.isPropertyAccessExpression(node.expression) ||
      !this.isImportedFromKysely(node.expression)
    ) {
      return undefined;
    }

    return { name: node.expression.name.text, args: node.arguments };
  }

  private isImportedFromKysely(node: ts.Node): boolean {
    return this.symbols.isImportedFrom(node, "kysely");
  }
}

export function evaluateEach(
  nodes: readonly ts.Expression[],
  evaluate: (node: ts.Expression) => unknown,
): unknown[] | typeof ast.UNRESOLVED {
  const values: unknown[] = [];

  for (const node of nodes) {
    const value = typescript.isSpreadElement(node) ? ast.UNRESOLVED : evaluate(node);

    if (value === ast.UNRESOLVED) {
      return ast.UNRESOLVED;
    }

    values.push(value);
  }

  return values;
}
