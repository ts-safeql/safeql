import { describe, expect, it, onTestFinished } from "vitest";
import { PluginTestDriver } from "../src/plugin-test-driver";

describe("PluginTestDriver", () => {
  it("should return the text of a query whose plugin names the argument", () => {
    // ARRANGE
    const driver = new PluginTestDriver({
      projectDir: import.meta.dirname,
      plugin: {
        name: "text",
        queryNodeKinds: [{ kind: "CallExpression" }],
        resolveQuery: ({ node: { arguments: values } }) => {
          return values[0]?.type === "Identifier" ? { kind: "text", node: values[0] } : "skip";
        },
      },
    });

    onTestFinished(() => driver.teardown());

    // ACT
    const result = driver.toBuilderSQL('const list = "SELECT 1"; query(list);');

    // ASSERT
    expect(result).toEqual({ sql: "SELECT 1" });
  });
});
