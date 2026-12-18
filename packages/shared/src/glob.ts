type GlobNode =
  | Readonly<{ kind: "text"; text: string }>
  | Readonly<{ kind: "any" }>
  | Readonly<{ kind: "star" }>
  | Readonly<{ kind: "class"; isMatch: (char: string) => boolean }>
  | Readonly<{ kind: "group"; quantifier: string; alternatives: readonly (readonly GlobNode[])[] }>;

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

const GROUP_ENDS: ReadonlySet<string> = new Set(["|", ")"]);

const TOKEN =
  /\\[^]|[?*+@!]\(|\*+(?!\()|\?|\[[!^]?(?:\]|\\[^]|\[:[a-z]+:\]|[^\]])(?:\\[^]|\[:[a-z]+:\]|[^\]])*\]|[^]/g;

const CLASS_MEMBER = /\[:([a-z]+):\]|(\\[^]|[^\\])-(\\[^]|[^\\])|\\([^])|([^])/g;

const POSIX_CLASSES: Readonly<Record<string, RegExp>> = {
  alnum: /[\p{L}\p{Nl}\p{Nd}]/u,
  alpha: /[\p{L}\p{Nl}]/u,
  blank: /[\p{Zs}\t]/u,
  cntrl: /\p{Cc}/u,
  digit: /\p{Nd}/u,
  lower: /\p{Ll}/u,
  punct: /\p{P}/u,
  space: /[\p{Z}\t\r\n\v\f]/u,
  upper: /\p{Lu}/u,
  word: /[\p{L}\p{Nl}\p{Nd}\p{Pc}]/u,
  xdigit: /[A-Fa-f0-9]/,
};

function parseGlob(pattern: string): readonly (readonly GlobNode[])[] {
  return listBraceExpansions(pattern).map((expanded) => {
    return new GlobParser(expanded.match(TOKEN) ?? []).parseSequence(false);
  });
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
    return listBraceExpansions(group.parts.join()).flatMap((part) => {
      return after.map((rest) => `${before}{${part}}${rest}`);
    });
  }

  return group.parts.flatMap(listBraceExpansions).flatMap((part) => {
    return after.map((rest) => `${before}${part}${rest}`);
  });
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
      return { end: index, parts };
    }
  }

  return null;
}

class GlobParser {
  private position = 0;

  constructor(private readonly tokens: readonly string[]) {}

  parseSequence(isNested: boolean): GlobNode[] {
    const nodes: GlobNode[] = [];

    while (this.position < this.tokens.length) {
      const token = this.tokens[this.position];

      if (isNested && GROUP_ENDS.has(token)) {
        break;
      }

      this.position++;
      nodes.push(...this.parseToken(token));
    }

    return nodes;
  }

  private parseToken(token: string): GlobNode[] {
    if (token.length === 2 && token.startsWith("\\")) {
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

    if (token.length > 1) {
      return [{ kind: "class", isMatch: toCharacterClass(token) }];
    }

    return [{ kind: "text", text: token }];
  }

  private parseGroup(token: string): GlobNode[] {
    const start = this.position;
    const alternatives = [this.parseSequence(true)];

    while (this.tokens[this.position] === "|") {
      this.position++;
      alternatives.push(this.parseSequence(true));
    }

    if (this.tokens[this.position] !== ")") {
      this.position = start;
      return [...this.parseToken(token.charAt(0)), { kind: "text", text: "(" }];
    }

    this.position++;
    return [{ kind: "group", quantifier: token.charAt(0), alternatives }];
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
      return (char: string) => first <= char && char <= last;
    }

    return (char: string) => char === (escaped ?? literal);
  });

  return (char) => tests.some((test) => test(char)) !== isNegated;
}

function toChar(member: string): string {
  return member.length === 2 ? member.charAt(1) : member;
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
          return start < this.text.length ? start + 1 : null;
        });
      case "class":
        return this.findEnds(step.starts, (start) => {
          return start < this.text.length && node.isMatch(this.text.charAt(start))
            ? start + 1
            : null;
        });
      case "star":
        return this.listEndsFrom(Math.min(...step.starts));
      case "group":
        return this.findGroupEnds(node, step);
    }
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
    let frontier: ReadonlySet<number> = step.starts;

    while (frontier.size > 0) {
      const found = this.findAlternativeEnds(node, { ...step, starts: frontier });
      const next = [...found].filter((end) => !ends.has(end));
      next.forEach((end) => ends.add(end));
      frontier = new Set(next);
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
