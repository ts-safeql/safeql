export type TextArray = readonly (string | null | TextArray)[];

type Items = (string | null | Items)[];

export function parseTextArray(text: string, delimiter: string): TextArray {
  const root: Items = [];
  const open = [root];

  for (const [token, quoted] of text.matchAll(TOKENS)) {
    const items = open.at(-1) ?? root;

    if (token === "{") {
      const inner: Items = [];
      items.push(inner);
      open.push(inner);
    } else if (token === "}") {
      open.pop();
    } else if (quoted !== undefined) {
      items.push(quoted.replaceAll(/\\(.)/gs, "$1"));
    } else if (open.length > 1) {
      items.push(...listBareItems(token, delimiter));
    }
  }

  const [parsed] = root;
  return Array.isArray(parsed) ? parsed : [];
}

export function hasNullElement(items: TextArray): boolean {
  return items.some((item) => item === null || (Array.isArray(item) && hasNullElement(item)));
}

const TOKENS = /"((?:[^"\\]|\\.)*)"|[{}]|[^{}"]+/gs;

function listBareItems(token: string, delimiter: string): (string | null)[] {
  return token
    .split(delimiter)
    .filter((item) => item !== "")
    .map((item) => (item === "NULL" ? null : item));
}
