import { definePlugin, type ResolvedQueryTypeCheckContext } from "@ts-safeql/plugin-utils";

export default definePlugin({
  name: "call-type-check-plugin",
  package: "./src/rules/ts-fixture/call-type-check-plugin.ts",
  setup() {
    return {
      queryNodeKinds: [{ kind: "CallExpression", callee: { property: { nameIn: ["run"] } } }],
      resolveQuery() {
        return { kind: "sql", text: "SELECT 1 AS one", sourcemaps: [], typeCheck: checkFragment };
      },
    };
  },
});

function checkFragment(ctx: ResolvedQueryTypeCheckContext) {
  const [fragment] = ctx.terminal.arguments;

  if (fragment.type !== "TaggedTemplateExpression" || !fragment.typeArguments || !ctx.output) {
    return undefined;
  }

  const [annotation] = fragment.typeArguments.params;
  const target = ctx.resolveExpectedType(annotation);
  const expected = target && ctx.getComparableString(target);
  const actual = ctx.getComparableString(ctx.output);

  if (expected === actual) {
    return undefined;
  }

  const kind = "incorrect-type-annotation" as const;
  return [{ kind, typeParameter: fragment.typeArguments, expected, actual }];
}
