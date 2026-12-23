import type { PluginResolvedTarget } from "@ts-safeql/plugin-utils";

export type ObjectField = Extract<PluginResolvedTarget, { kind: "object" }>["value"][number];

export function isType(target: PluginResolvedTarget, name: string): boolean {
  return target.kind === "type" && target.value === name;
}

export function isQuotedString(text: string): boolean {
  return /^'(?:[^'\\]|\\.)*'$/.test(text);
}

export function quoteString(value: string): string {
  const escaped = JSON.stringify(value).slice(1, -1).replaceAll('\\"', '"');
  return `'${escaped.replaceAll("'", "\\'")}'`;
}

export function listMembers(target: PluginResolvedTarget): PluginResolvedTarget[] {
  return target.kind === "union" ? target.value : [target];
}

export function removeType(target: PluginResolvedTarget, name: string): PluginResolvedTarget {
  const members = listMembers(target).filter((member) => !isType(member, name));
  return members.length === 1 ? members[0] : { kind: "union", value: members };
}

export function readFieldType([, type, optional]: ObjectField): PluginResolvedTarget {
  return optional
    ? { kind: "union", value: [...listMembers(type), { kind: "type", value: "undefined" }] }
    : type;
}
