import type { TSESTree } from "@typescript-eslint/utils";

class EstreeNodeAccessor {
  getRootIdentifier(params: { node: TSESTree.Expression }): TSESTree.Identifier | undefined {
    const node = this.unwrap(params.node);

    switch (node.type) {
      case "Identifier":
        return node;
      case "MemberExpression":
        return this.getRootIdentifier({ node: node.object });
      case "CallExpression":
        return this.getRootIdentifier({ node: node.callee });
      default:
        return undefined;
    }
  }

  getMethodName(params: { node: TSESTree.Expression }): string | undefined {
    const node = this.unwrap(params.node);

    if (node.type === "MemberExpression") {
      return this.getPropertyName(node);
    }

    if (node.type === "CallExpression" && node.callee.type === "MemberExpression") {
      return this.getPropertyName(node.callee);
    }

    return undefined;
  }

  unwrap(node: TSESTree.Expression): TSESTree.Expression;
  unwrap(node: TSESTree.Node): TSESTree.Node;

  unwrap(node: TSESTree.Node): TSESTree.Node {
    switch (node.type) {
      case "ChainExpression":
      case "TSNonNullExpression":
      case "TSAsExpression":
      case "TSSatisfiesExpression":
      case "TSTypeAssertion":
      case "TSInstantiationExpression":
        return this.unwrap(node.expression);
      case "AwaitExpression":
        return this.unwrap(node.argument);
      default:
        return node;
    }
  }

  getMemberNames(params: { node: TSESTree.Expression }): string[] {
    const node = this.unwrap(params.node);

    if (node.type === "Identifier") {
      return [node.name];
    }

    if (node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier") {
      return [...this.getMemberNames({ node: node.object }), node.property.name];
    }

    return [];
  }

  getStringLiterals(params: {
    nodes: readonly (TSESTree.Expression | TSESTree.SpreadElement | null)[];
  }): string[] | undefined {
    const parts: string[] = [];

    for (const node of params.nodes) {
      const value = this.getStringValue(node);

      if (value === undefined) {
        return undefined;
      }

      parts.push(value);
    }

    return parts;
  }

  getStringValue(node: TSESTree.Node | null | undefined): string | undefined {
    if (node?.type === "Literal" && typeof node.value === "string") {
      return node.value;
    }

    if (node?.type === "TemplateLiteral" && node.expressions.length === 0) {
      const [quasi] = node.quasis;
      return this.readCookedText(quasi);
    }

    return undefined;
  }

  hasDescendant(node: TSESTree.Node, predicate: (node: TSESTree.Node) => boolean): boolean {
    return (
      predicate(node) ||
      this.listChildren(node).some((child) => this.hasDescendant(child, predicate))
    );
  }

  resolveTemplateText<Stop>(
    template: TSESTree.TemplateLiteral,
    resolve: (expression: TSESTree.Expression, text: string) => string | Stop,
  ): string | Stop {
    const [head] = template.quasis;
    let text = this.readCookedText(head);

    for (const [index, expression] of template.expressions.entries()) {
      const resolved = resolve(expression, text);

      if (typeof resolved !== "string") {
        return resolved;
      }

      text += resolved + this.readCookedText(template.quasis[index + 1]);
    }

    return text;
  }

  listDescendants(node: TSESTree.Node): TSESTree.Node[] {
    return [node, ...this.listChildren(node).flatMap((child) => this.listDescendants(child))];
  }

  getRoot(node: TSESTree.Node): TSESTree.Node {
    return node.parent ? this.getRoot(node.parent) : node;
  }

  listChildren(node: TSESTree.Node): TSESTree.Node[] {
    return Object.entries(node)
      .filter(([key]) => key !== "parent")
      .flatMap(([, value]: [string, unknown]) => (Array.isArray(value) ? value : [value]))
      .filter((value): value is TSESTree.Node => this.isNode(value));
  }

  private getPropertyName({ computed, property }: TSESTree.MemberExpression): string | undefined {
    if (computed) {
      return this.getStringValue(property);
    }

    return property.type === "Identifier" ? property.name : undefined;
  }

  private readCookedText(element: TSESTree.TemplateElement | undefined): string {
    return element === undefined ? "" : (element.value.cooked ?? element.value.raw);
  }

  private isNode(value: unknown): value is TSESTree.Node {
    return typeof value === "object" && value !== null && "type" in value;
  }
}

export const estree = new EstreeNodeAccessor();
