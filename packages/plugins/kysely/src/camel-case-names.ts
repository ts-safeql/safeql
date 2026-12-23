import type { PluginResolvedTarget } from "@ts-safeql/plugin-utils";
import { CamelCasePlugin } from "kysely";

export class CamelCaseNames extends CamelCasePlugin {
  toColumnName(alias: string): string {
    return this.snakeCase(alias);
  }

  toResultType(type: PluginResolvedTarget): PluginResolvedTarget {
    if (this.opt.maintainNestedObjectKeys) {
      return type;
    }

    switch (type.kind) {
      case "object":
        return {
          kind: "object",
          value: type.value.map(([name, field, optional]) => {
            return [this.camelCase(name), this.toResultType(field), optional];
          }),
        };
      case "array":
        return { kind: "array", value: this.toResultType(type.value) };
      case "union":
        return { kind: "union", value: type.value.map((member) => this.toResultType(member)) };
      default:
        return type;
    }
  }
}
