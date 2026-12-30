import { definePlugin, type ResolvedQueryTypeCheckContext } from "@ts-safeql/plugin-utils";

export default definePlugin({
  name: "call-type-check-plugin",
  package: "./src/rules/ts-fixture/call-type-check-plugin.ts",
  setup(config: { text?: string; skipTypeAnnotations?: boolean }) {
    const { text = "SELECT 1 AS one", skipTypeAnnotations } = config;

    return {
      queryNodeKinds: [{ kind: "CallExpression", callee: { property: { nameIn: ["run"] } } }],
      resolveQuery() {
        return { kind: "sql", text, sourcemaps: [], skipTypeAnnotations, typeCheck: checkFragment };
      },
    };
  },
});

function checkFragment(ctx: ResolvedQueryTypeCheckContext) {
  const [fragment] = ctx.terminal.arguments;

  if (fragment.type !== "TaggedTemplateExpression" || !fragment.typeArguments) {
    return undefined;
  }

  const [annotation] = fragment.typeArguments.params;
  const expected = ctx.resolveExpectedType(annotation);

  if (expected === null) {
    return undefined;
  }

  const kind = "type-annotation" as const;
  return [{ kind, typeParameter: fragment.typeArguments, expected, actual: ctx.output }];
}
