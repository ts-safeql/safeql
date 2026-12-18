import { describe, expect, it } from "vitest";
import { isAssignableTo, type PluginResolvedTarget } from "../src/index";

const NUMBER: PluginResolvedTarget = { kind: "type", value: "number" };

describe("isAssignableTo", () => {
  it("should tell an optional property from a required one", () => {
    // ARRANGE
    const required: PluginResolvedTarget = { kind: "object", value: [["id", NUMBER]] };
    const optional: PluginResolvedTarget = { kind: "object", value: [["id", NUMBER, true]] };

    // ACT
    const same = isAssignableTo(required, required);
    const loosened = isAssignableTo(required, optional);

    // ASSERT
    expect({ same, loosened }).toEqual({ same: true, loosened: false });
  });
});
