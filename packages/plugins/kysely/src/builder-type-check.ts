import type { TSESTree } from "@typescript-eslint/utils";
import {
  ast,
  type TypeAnnotationCheck,
  type PluginResolvedTarget,
  type ResolvedQueryTypeCheckContext,
  typescript,
} from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";
import type { CamelCaseNames } from "./camel-case-names";

export type TypedBuilderFragment =
  | { kind: "column"; alias: string; tag: ts.TaggedTemplateExpression }
  | { kind: "condition"; tag: ts.TaggedTemplateExpression };

interface BuilderFragmentTypeCheckerParams {
  fragments: readonly TypedBuilderFragment[];
  checker: ts.TypeChecker;
  camelCase: CamelCaseNames | undefined;
}

interface ExpectedTypeParams {
  fragment: TypedBuilderFragment;
  annotation: TSESTree.TypeNode;
  ctx: ResolvedQueryTypeCheckContext;
}

export class BuilderFragmentTypeChecker {
  private readonly fragments: readonly TypedBuilderFragment[];
  private readonly checker: ts.TypeChecker;
  private readonly camelCase: CamelCaseNames | undefined;

  constructor({ fragments, checker, camelCase }: BuilderFragmentTypeCheckerParams) {
    this.fragments = fragments;
    this.checker = checker;
    this.camelCase = camelCase;
  }

  check(ctx: ResolvedQueryTypeCheckContext): TypeAnnotationCheck[] | undefined {
    const checks = this.fragments
      .map((fragment) => this.checkFragment(fragment, ctx))
      .filter((check): check is TypeAnnotationCheck => check !== undefined);

    return checks.length > 0 ? checks : undefined;
  }

  private checkFragment(
    fragment: TypedBuilderFragment,
    ctx: ResolvedQueryTypeCheckContext,
  ): TypeAnnotationCheck | undefined {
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

    return { kind: "type-annotation", typeParameter, expected, actual };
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

    const columnName = this.camelCase?.toColumnName(fragment.alias) ?? fragment.alias;
    const [, type] = output.value.find(([key]) => key === columnName) ?? [];

    if (type === undefined) {
      return null;
    }

    return this.camelCase?.renameNestedFields(type) ?? type;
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
