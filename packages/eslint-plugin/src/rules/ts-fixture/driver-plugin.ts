import type { TSESTree } from "@typescript-eslint/utils";
import { definePlugin, type QuerySourceMapEntry } from "@ts-safeql/plugin-utils";

export default definePlugin({
  name: "driver-test",
  package: "./src/rules/ts-fixture/driver-plugin.ts",
  chooseConnection({ connections: [connection] }) {
    return { connection, note: "Checked by the first connection." };
  },
  setup() {
    return {
      onTarget({ node }) {
        return node.tag.type === "Identifier" && node.tag.name === "rows"
          ? { transform: "{type}[]" }
          : undefined;
      },
      queryNodeKinds: [{ kind: "CallExpression", callee: { property: { nameIn: ["run"] } } }],
      resolveQuery({ node, unstable_typescript }) {
        const [template, values] = node.arguments;
        const source = unstable_typescript?.tsNode.getText();

        if (
          template?.type !== "TemplateLiteral" ||
          values?.type !== "ArrayExpression" ||
          source === undefined
        ) {
          return "skip";
        }

        return {
          kind: "sql",
          ...readTemplate({ node, template, source }),
          values: values.elements.filter(isExpression),
        };
      },
    };
  },
});

interface ReadTemplateParams {
  readonly node: TSESTree.CallExpression;
  readonly template: TSESTree.TemplateLiteral;
  readonly source: string;
}

function readTemplate({ node, template, source }: ReadTemplateParams) {
  const [nodeStart] = node.range;
  const [templateStart] = template.range;

  const readSource = (start: number, end: number) => {
    return { start, end, text: source.slice(start, end) };
  };

  const sourcemaps: QuerySourceMapEntry[] = [
    {
      original: readSource(0, templateStart - nodeStart),
      generated: { start: 0, end: 0, text: "" },
    },
  ];

  let text = "";

  template.quasis.forEach((quasi, index) => {
    text += quasi.value.raw;
    const expression = template.expressions.at(index);

    if (expression?.type === "Literal") {
      const value = String(expression.value);
      const [start, end] = expression.range;

      sourcemaps.push({
        original: readSource(start - nodeStart - "${".length, end - nodeStart + "}".length),
        generated: { start: text.length, end: text.length + value.length, text: value },
      });

      text += value;
    }
  });

  return { text, sourcemaps };
}

function isExpression(
  element: TSESTree.ArrayExpression["elements"][number],
): element is TSESTree.Expression {
  return element !== null && element.type !== "SpreadElement";
}
