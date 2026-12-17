export function objectKeysNonEmpty<T extends object>(obj: T): [keyof T, ...(keyof T)[]] {
  const keys = Object.keys(obj) as (keyof T)[];

  if (keys.length === 0) {
    throw new Error("expected non-empty object");
  }

  return keys as [keyof T, ...(keyof T)[]];
}

type Obj = Record<string, unknown>;

function isPlainObject(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function deepMergeDefaults<T extends Obj>(target: T, defaults: Obj): T {
  const result: Obj = { ...target };

  for (const key of Object.keys(defaults)) {
    if (!(key in result) || result[key] === undefined) {
      result[key] = defaults[key];
      continue;
    }

    if (isPlainObject(result[key]) && isPlainObject(defaults[key])) {
      result[key] = deepMergeDefaults(result[key], defaults[key]);
    }
  }

  return result as T;
}

export function normalizeIndent<T extends string>(template: TemplateStringsArray, ...args: T[]): T {
  const fullString = template.reduce((accumulator, str, i) => {
    return accumulator + str + (args[i] || "");
  }, "");
  const lines = fullString.split("\n");
  const nonEmptyLines = lines.filter((line) => line.trim() !== "");
  if (nonEmptyLines.length === 0) {
    return "" as T;
  }
  const indent = nonEmptyLines[0].match(/^\s*/)?.[0];
  const normalized = nonEmptyLines.map((line) => line.replace(indent!, "")).join("\n");
  return normalized as T;
}
