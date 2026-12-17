type Group = Readonly<{ end: number; parts: readonly string[] }>;

const regexes = new Map<string, RegExp>();

export function isGlobMatch(glob: string, text: string): boolean {
  const [negations = ""] = /^!*/.exec(glob) ?? [];
  const pattern = glob.slice(negations.length);
  const regex = regexes.get(pattern) ?? buildRegex(pattern);
  regexes.set(pattern, regex);
  return regex.test(text) === (negations.length % 2 === 0);
}

const TOKEN = /\\[^]|[?*+@!]\(|\*+(?!\()|\?|\[[!^]?(?:\][^\]]*|[^\]]+)\]|[^]/g;
const QUANTIFIERS: Readonly<Record<string, string>> = { "?": "?", "*": "*", "+": "+", "@": "" };
const GROUP_ENDS: ReadonlySet<string> = new Set(["|", ")"]);

function buildRegex(pattern: string): RegExp {
  const sources = listBraceExpansions(pattern).map((expanded) => {
    return new GlobRegexBuilder(expanded.match(TOKEN) ?? []).buildSequence(false);
  });

  return new RegExp(`^(?:${sources.join("|")})$`, "s");
}

function listBraceExpansions(pattern: string): readonly string[] {
  const start = pattern.search(/(?<!\\)\{/);
  const group = start < 0 ? null : readBraceGroup(pattern, start);

  if (group === null) {
    return [pattern];
  }

  const before = pattern.slice(0, start);
  const after = listBraceExpansions(pattern.slice(group.end + 1));

  if (group.parts.length === 1) {
    return after.map((rest) => `${before}{${group.parts.join()}}${rest}`);
  }

  return group.parts.flatMap(listBraceExpansions).flatMap((part) => {
    return after.map((rest) => `${before}${part}${rest}`);
  });
}

function readBraceGroup(text: string, start: number): Group | null {
  const cuts = [start];
  let depth = 0;

  for (let index = start; index < text.length; index++) {
    const char = text.charAt(index);

    if (char === "\\") {
      index++;
    } else if (char === "{") {
      depth++;
    } else if (char === "," && depth === 1) {
      cuts.push(index);
    } else if (char === "}" && --depth === 0) {
      const parts = cuts.map((cut, part) => text.slice(cut + 1, cuts[part + 1] ?? index));
      return { end: index, parts };
    }
  }

  return null;
}

class GlobRegexBuilder {
  private position = 0;

  constructor(private readonly tokens: readonly string[]) {}

  buildSequence(isNested: boolean): string {
    let source = "";

    while (this.position < this.tokens.length) {
      const token = this.tokens[this.position];

      if (isNested && GROUP_ENDS.has(token)) {
        break;
      }

      this.position++;
      source += this.buildToken(token, isNested);
    }

    return source;
  }

  private buildToken(token: string, isNested: boolean): string {
    if (token.startsWith("\\")) {
      return quoteRegex(token.slice(1));
    }

    if (token.length === 2 && token.endsWith("(")) {
      return this.buildExtglob(token, isNested);
    }

    if (token.startsWith("*")) {
      return ".*";
    }

    if (token === "?") {
      return ".";
    }

    return token.length > 1 ? toCharacterClass(token) : quoteRegex(token);
  }

  private buildExtglob(token: string, isNested: boolean): string {
    const kind = token.charAt(0);
    const start = this.position;
    const alternatives = this.buildAlternatives();

    if (alternatives === null) {
      this.position = start;
      return quoteRegex(token);
    }

    if (kind !== "!") {
      return `(?:${alternatives})${QUANTIFIERS[kind]}`;
    }

    const rest = this.buildSequence(isNested);
    return `(?:(?!(?:${alternatives})${rest}${isNested ? "" : "$"}).*)${rest}`;
  }

  private buildAlternatives(): string | null {
    const alternatives = [this.buildSequence(true)];

    while (this.tokens[this.position] === "|") {
      this.position++;
      alternatives.push(this.buildSequence(true));
    }

    if (this.tokens[this.position] !== ")") {
      return null;
    }

    this.position++;
    return alternatives.join("|");
  }
}

function toCharacterClass(token: string): string {
  const body = token.slice(1, -1);
  const isNegated = /^[!^]/.test(body);
  const members = (isNegated ? body.slice(1) : body).replaceAll(/[\\\]^[]/g, "\\$&");
  return `[${isNegated ? "^" : ""}${members}]`;
}

function quoteRegex(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
