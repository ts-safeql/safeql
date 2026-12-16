import type { TSESTree } from "@typescript-eslint/utils";
import {
  ast,
  type IncorrectTypeAnnotationReport,
  type PluginResolvedTarget,
  type ResolvedQueryTypeCheckContext,
  typescript,
} from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";

export type TypedBuilderFragment =
  | { kind: "column"; alias: string; tag: ts.TaggedTemplateExpression }
  | { kind: "condition"; tag: ts.TaggedTemplateExpression };

interface ExpectedTypeParams {
  fragment: TypedBuilderFragment;
  annotation: TSESTree.TypeNode;
  ctx: ResolvedQueryTypeCheckContext;
}

export class BuilderFragmentTypeChecker {
  private readonly fragments: readonly TypedBuilderFragment[];
  private readonly checker: ts.TypeChecker;

  constructor(fragments: readonly TypedBuilderFragment[], checker: ts.TypeChecker) {
    this.fragments = fragments;
    this.checker = checker;
  }

  check(ctx: ResolvedQueryTypeCheckContext): IncorrectTypeAnnotationReport[] | undefined {
    const reports = this.fragments
      .map((fragment) => this.checkFragment(fragment, ctx))
      .filter((report): report is IncorrectTypeAnnotationReport => report !== undefined);

    return reports.length > 0 ? reports : undefined;
  }

  private checkFragment(
    fragment: TypedBuilderFragment,
    ctx: ResolvedQueryTypeCheckContext,
  ): IncorrectTypeAnnotationReport | undefined {
    const tag = this.findTaggedTemplate(ctx.terminal, fragment.tag);

    if (tag === undefined) {
      return undefined;
    }

    const typeParameter = tag.typeArguments;

    if (typeParameter === undefined) {
      return undefined;
    }

    const [annotation] = typeParameter.params;

    if (annotation === undefined) {
      return undefined;
    }

    const actual = this.getActualType(fragment, ctx.output);
    const expected = this.getExpectedType({ fragment, annotation, ctx });

    if (actual === null || expected === null) {
      return undefined;
    }

    const expectedText = ctx.getComparableString(expected);
    const actualText = ctx.getComparableString(actual);

    if (expectedText === actualText) {
      return undefined;
    }

    return {
      kind: "incorrect-type-annotation",
      typeParameter,
      expected: expectedText,
      actual: actualText,
    };
  }

  private findTaggedTemplate(
    anchor: TSESTree.Node,
    tag: ts.TaggedTemplateExpression,
  ): TSESTree.TaggedTemplateExpression | undefined {
    const start = tag.getStart();
    const end = tag.getEnd();
    let node: TSESTree.Node | undefined = ast.estree.getRoot(anchor);

    while (node !== undefined) {
      const [nodeStart, nodeEnd]: TSESTree.Range = node.range;

      if (node.type === "TaggedTemplateExpression" && nodeStart === start && nodeEnd === end) {
        return node;
      }

      node = ast.estree
        .listChildren(node)
        .find(({ range: [childStart, childEnd] }) => childStart <= start && childEnd >= end);
    }

    return undefined;
  }

  private getActualType(
    fragment: TypedBuilderFragment,
    output: PluginResolvedTarget | null,
  ): PluginResolvedTarget | null {
    if (fragment.kind === "condition") {
      return BOOLEAN;
    }

    if (output?.kind !== "object") {
      return null;
    }

    const [, type] = output.value.find(([key]) => key === fragment.alias) ?? [];
    return type ?? null;
  }

  private getExpectedType({
    fragment,
    annotation,
    ctx,
  }: ExpectedTypeParams): PluginResolvedTarget | null {
    if (fragment.kind === "condition" && this.isBooleanAnnotation(fragment.tag)) {
      return BOOLEAN;
    }

    return ctx.resolveExpectedType(annotation);
  }

  private isBooleanAnnotation(tag: ts.TaggedTemplateExpression): boolean {
    const [annotation] = tag.typeArguments ?? [];

    return (
      annotation !== undefined && this.isBooleanType(this.checker.getTypeAtLocation(annotation))
    );
  }

  private isBooleanType(type: ts.Type): boolean {
    if ((type.flags & (typescript.TypeFlags.Boolean | typescript.TypeFlags.BooleanLiteral)) !== 0) {
      return true;
    }

    return type.isUnionOrIntersection() && type.types.some((member) => this.isBooleanType(member));
  }
}

const BOOLEAN: PluginResolvedTarget = { kind: "type", value: "boolean" };
