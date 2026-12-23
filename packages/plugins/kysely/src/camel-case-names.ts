import type { PluginResolvedTarget } from "@ts-safeql/plugin-utils";
import { CamelCasePlugin } from "kysely";

export class CamelCaseNames extends CamelCasePlugin {
  toColumnName(alias: string): string {
    return this.snakeCase(alias);
  }

  renameFields(row: PluginResolvedTarget): PluginResolvedTarget {
    if (row.kind !== "object") {
      return row;
    }

    return {
      kind: "object",
      value: row.value.map(([name, type, optional]) => {
        return [this.camelCase(name), this.renameNestedFields(type), optional];
      }),
    };
  }

  renameNestedFields(type: PluginResolvedTarget): PluginResolvedTarget {
    if (this.opt.maintainNestedObjectKeys) {
      return type;
    }

    switch (type.kind) {
      case "object":
        return this.renameFields(type);
      case "array":
        return { kind: "array", value: this.renameNestedFields(type.value) };
      case "union":
        return {
          kind: "union",
          value: type.value.map((member) => this.renameNestedFields(member)),
        };
      default:
        return type;
    }
  }
}
