type GlobNode =
  | Readonly<{ kind: "text"; text: string }>
  | Readonly<{ kind: "any" }>
  | Readonly<{ kind: "star" }>
  | Readonly<{ kind: "class"; isMatch: (char: string) => boolean }>
  | Readonly<{ kind: "group"; quantifier: string; alternatives: readonly (readonly GlobNode[])[] }>;

type Delimiters = Readonly<{ separator: string; close: string }>;

type BraceJoin = Readonly<{ before: string; choices: readonly string[]; after: readonly string[] }>;

const parsed = new Map<string, readonly (readonly GlobNode[])[]>();

export function isGlobMatch(glob: string, text: string): boolean {
  const [negations = ""] = /^!*/.exec(glob) ?? [];
  const pattern = glob.slice(negations.length);
  const sequences = parsed.get(pattern) ?? parseGlob(pattern);
  parsed.set(pattern, sequences);
  const matcher = new GlobMatcher(text);
  const isMatch = sequences.some((sequence) => matcher.isFullMatch(sequence));
  return isMatch === (negations.length % 2 === 0);
}

const GROUP: Delimiters = { separator: "|", close: ")" };
const MAX_EXPANSIONS = 100_000;

const TOKEN =
  /\\[^]|[?*+@!]\(|\*+(?!\()|\?|\[[!^]?(?:\]|\\[^]|\[:[a-z]+:\]|[^\]])(?:\\[^]|\[:[a-z]+:\]|[^\]])*\]|[^]/gu;

const CLASS_MEMBER = /\[:([a-z]+):\]|(\\[^]|[^\\])-(\\[^]|[^\\])|\\([^])|([^])/gu;

const POSIX_CLASSES: Readonly<Record<string, RegExp>> = {
  alnum: /[\p{L}\p{Nl}\p{Nd}]/u,
  ascii: /[\0-\x7F]/,
  alpha: /[\p{L}\p{Nl}]/u,
  blank: /[\p{Zs}\t]/u,
  cntrl: /\p{Cc}/u,
  digit: /\p{Nd}/u,
  graph: /[^\p{Z}\p{C}]/u,
  lower: /\p{Ll}/u,
  print: /[^\p{C}]/u,
  punct: /\p{P}/u,
  space: /[\p{Z}\t\r\n\v\f]/u,
  upper: /\p{Lu}/u,
  word: /[\p{L}\p{Nl}\p{Nd}\p{Pc}]/u,
  xdigit: /[A-Fa-f0-9]/,
};

function parseGlob(pattern: string): readonly (readonly GlobNode[])[] {
  return listBraceExpansions(pattern).map((expanded) => {
    return new GlobParser(expanded.match(TOKEN) ?? []).parseSequence(null);
  });
}

function listBraceExpansions(pattern: string): readonly string[] {
  const group = findBraceGroup(pattern);

  if (group === null) {
    return [pattern];
  }

  const { start, end, parts } = group;
  const after = listBraceExpansions(pattern.slice(end + 1));

  const choices =
    parts.length === 1
      ? listBraceExpansions(parts.join()).map((part) => `{${part}}`)
      : parts.flatMap(listBraceExpansions);

  return joinExpansions({ before: pattern.slice(0, start), choices, after });
}

function joinExpansions({ before, choices, after }: BraceJoin): string[] {
  const expansions: string[] = [];

  for (const choice of choices) {
    for (const rest of after) {
      if (expansions.length === MAX_EXPANSIONS) {
        return expansions;
      }

      expansions.push(`${before}${choice}${rest}`);
    }
  }

  return expansions;
}

function findBraceGroup(pattern: string) {
  for (const { index } of pattern.matchAll(/(?<!\\)\{/g)) {
    const group = readBraceGroup(pattern, index);

    if (group !== null) {
      return group;
    }
  }

  return null;
}

function readBraceGroup(text: string, start: number) {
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
      return { start, end: index, parts };
    }
  }

  return null;
}

class GlobParser {
  private position = 0;
  private readonly unclosed = new Set<string>();

  constructor(private readonly tokens: readonly string[]) {}

  parseSequence(delimiters: Delimiters | null): GlobNode[] {
    const nodes: GlobNode[] = [];

    while (this.position < this.tokens.length) {
      const token = this.tokens[this.position];

      if (token === delimiters?.separator || token === delimiters?.close) {
        break;
      }

      this.position++;
      nodes.push(...this.parseToken(token));
    }

    return nodes;
  }

  private parseToken(token: string): GlobNode[] {
    if (token.length > 1 && token.startsWith("\\")) {
      return [{ kind: "text", text: token.slice(1) }];
    }

    if (token.length === 2 && token.endsWith("(")) {
      return this.parseGroup(token);
    }

    if (token.startsWith("*")) {
      return [{ kind: "star" }];
    }

    if (token === "?") {
      return [{ kind: "any" }];
    }

    if (token.length > 1 && token.startsWith("[")) {
      return [{ kind: "class", isMatch: toCharacterClass(token) }];
    }

    return [{ kind: "text", text: token }];
  }

  private parseGroup(token: string): GlobNode[] {
    const start = this.position;
    const alternatives = this.parseAlternatives(GROUP);

    if (alternatives === null) {
      this.position = start;
      return [...this.parseToken(token.charAt(0)), { kind: "text", text: "(" }];
    }

    return [{ kind: "group", quantifier: token.charAt(0), alternatives }];
  }

  private parseAlternatives(delimiters: Delimiters): GlobNode[][] | null {
    const key = `${delimiters.close}${this.position}`;

    if (this.unclosed.has(key)) {
      return null;
    }

    const alternatives = [this.parseSequence(delimiters)];

    while (this.tokens[this.position] === delimiters.separator) {
      this.position++;
      alternatives.push(this.parseSequence(delimiters));
    }

    if (this.tokens[this.position] !== delimiters.close) {
      this.unclosed.add(key);
      return null;
    }

    this.position++;
    return alternatives;
  }
}

function toCharacterClass(token: string): (char: string) => boolean {
  const body = token.slice(1, -1);
  const isNegated = /^[!^]/.test(body);
  const members = [...(isNegated ? body.slice(1) : body).matchAll(CLASS_MEMBER)];

  const tests = members.map(([, posix, from, to, escaped, literal]) => {
    if (posix !== undefined) {
      return (char: string) => POSIX_CLASSES[posix]?.test(char) ?? false;
    }

    if (from !== undefined && to !== undefined) {
      const [first, last] = [toChar(from), toChar(to)];
      return (char: string) => isBetween({ char, first, last });
    }

    return (char: string) => char === (escaped ?? literal);
  });

  return (char) => tests.some((test) => test(char)) !== isNegated;
}

function isBetween({ char, first, last }: Readonly<{ char: string; first: string; last: string }>) {
  const codePoint = char.codePointAt(0) ?? -1;
  return (first.codePointAt(0) ?? 0) <= codePoint && codePoint <= (last.codePointAt(0) ?? -1);
}

function toChar(member: string): string {
  return member.startsWith("\\") && member.length > 1 ? member.slice(1) : member;
}

type GroupNode = Extract<GlobNode, { kind: "group" }>;

type Step = Readonly<{ starts: ReadonlySet<number>; rest: readonly (readonly GlobNode[])[] }>;

type Exclusion = Readonly<{ node: GroupNode; start: number; rest: Step["rest"] }>;

class GlobMatcher {
  constructor(private readonly text: string) {}

  isFullMatch(sequence: readonly GlobNode[]): boolean {
    return this.findSequenceEnds(sequence, { starts: new Set([0]), rest: [] }).has(
      this.text.length,
    );
  }

  private findSequenceEnds(sequence: readonly GlobNode[], { starts, rest }: Step): Set<number> {
    let ends = new Set(starts);

    for (const [index, node] of sequence.entries()) {
      ends = this.findNodeEnds(node, { starts: ends, rest: [sequence.slice(index + 1), ...rest] });
    }

    return ends;
  }

  private findNodeEnds(node: GlobNode, step: Step): Set<number> {
    switch (node.kind) {
      case "text":
        return this.findEnds(step.starts, (start) => {
          return this.text.startsWith(node.text, start) ? start + node.text.length : null;
        });
      case "any":
        return this.findEnds(step.starts, (start) => {
          const char = this.readChar(start);
          return char === "" ? null : start + char.length;
        });
      case "class":
        return this.findEnds(step.starts, (start) => {
          const char = this.readChar(start);
          return char !== "" && node.isMatch(char) ? start + char.length : null;
        });
      case "star":
        return this.listEndsFrom(Math.min(...step.starts));
      case "group":
        return this.findGroupEnds(node, step);
    }
  }

  private readChar(start: number): string {
    const codePoint = this.text.codePointAt(start);
    return codePoint === undefined ? "" : String.fromCodePoint(codePoint);
  }

  private findEnds(starts: ReadonlySet<number>, findEnd: (start: number) => number | null) {
    return new Set([...starts].map(findEnd).filter((end) => end !== null));
  }

  private listEndsFrom(start: number): Set<number> {
    const count = Math.max(this.text.length - start + 1, 0);
    return new Set(Array.from({ length: count }, (_, offset) => start + offset));
  }

  private findGroupEnds(node: GroupNode, step: Step): Set<number> {
    switch (node.quantifier) {
      case "?":
        return new Set([...step.starts, ...this.findAlternativeEnds(node, step)]);
      case "+":
        return this.findRepeatedEnds(node, step);
      case "*":
        return new Set([...step.starts, ...this.findRepeatedEnds(node, step)]);
      case "!":
        return this.findExcludedEnds(node, step);
      default:
        return this.findAlternativeEnds(node, step);
    }
  }

  private findAlternativeEnds(node: GroupNode, step: Step): Set<number> {
    return new Set(
      node.alternatives.flatMap((alternative) => [...this.findSequenceEnds(alternative, step)]),
    );
  }

  private findRepeatedEnds(node: GroupNode, step: Step): Set<number> {
    const ends = new Set<number>();
    const expanded = new Set<number>();
    let frontier: ReadonlySet<number> = step.starts;

    while (frontier.size > 0) {
      frontier.forEach((start) => expanded.add(start));
      const found = this.findAlternativeEnds(node, { ...step, starts: frontier });
      found.forEach((end) => ends.add(end));
      frontier = new Set([...found].filter((end) => !expanded.has(end)));
    }

    return ends;
  }

  private findExcludedEnds(node: GroupNode, { starts, rest }: Step): Set<number> {
    return new Set(
      [...starts]
        .filter((start) => !this.isExcludedAt({ node, start, rest }))
        .flatMap((start) => [...this.listEndsFrom(start)]),
    );
  }

  private isExcludedAt({ node, start, rest }: Exclusion) {
    let ends = this.findAlternativeEnds(node, { starts: new Set([start]), rest });

    for (const [index, sequence] of rest.entries()) {
      ends = this.findSequenceEnds(sequence, { starts: ends, rest: rest.slice(index + 1) });
    }

    return ends.has(this.text.length);
  }
}
