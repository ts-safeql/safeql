export function unwrapNodeText(detail: Uint8Array, statement: string): string {
  const texts = [statement, statement.replaceAll("''", "'")].map((text) => Buffer.from(text));
  return new LineJoiner(Buffer.from(detail), texts).join();
}

const LINE_LENGTH = 78;
const CONTEXT_LENGTH = 32;
const NEWLINE = 0x0a;
const SPACE = 0x20;
const BACKSLASH = 0x5c;
const ESCAPED_BYTES = new Set(Buffer.from(' \n\t(){}\\<"0123456789+-'));
const TOKEN_ENDS = new Set(Buffer.from(' \n(){}"'));
const FIELD_NAME = /^:\w+ /;

type LineBreak = {
  readonly end: number;
  readonly dropsSpace: boolean;
};

type Line = {
  readonly start: number;
  readonly dumpStart: number;
  readonly breaks: readonly LineBreak[];
  choice: number;
};

type PrintedLine = {
  readonly end: number;
  readonly next: number;
};

type BreakChoice = {
  readonly start: number;
  readonly newlinesBefore: readonly number[];
  readonly end: number;
};

class LineJoiner {
  private readonly input: Buffer;
  private readonly texts: readonly Buffer[];
  private readonly dump: Buffer;
  private readonly lines: Line[] = [];
  private dumpLength = 0;
  private verified = 0;

  constructor(input: Buffer, texts: readonly Buffer[]) {
    this.input = input;
    this.texts = texts;
    this.dump = Buffer.alloc(input.length);
  }

  join(): string {
    this.openLine(0);

    for (let line = this.lines.at(-1); line !== undefined; line = this.lines.at(-1)) {
      const lineBreak = line.breaks[++line.choice];

      if (lineBreak === undefined) {
        this.lines.pop();
        continue;
      }

      this.applyBreak(line, lineBreak);
      const finished = lineBreak.end === this.input.length - 1;

      if (!this.checkLines(finished)) {
        continue;
      }

      if (finished) {
        return this.dump.toString("utf8", 0, this.dumpLength);
      }

      this.openLine(lineBreak.end + 1);
    }

    throw new Error("the node text cannot be unwrapped into what PostgreSQL printed");
  }

  private openLine(start: number): void {
    const newlines = this.findNewlines(start);

    const breaks = newlines
      .map((end, index) => ({
        end,
        matches: this.countStatementMatches({
          start,
          newlinesBefore: newlines.slice(0, index),
          end,
        }),
      }))
      .sort((first, second) => second.matches - first.matches || second.end - first.end)
      .flatMap(({ end }) => this.listBreaks(start, end));

    this.lines.push({ start, dumpStart: this.dumpLength, breaks, choice: -1 });
  }

  private findNewlines(start: number): number[] {
    const newlines: number[] = [];
    const last = Math.min(start + LINE_LENGTH, this.input.length - 1);

    for (let end = start + 1; end <= last; end++) {
      if (this.input[end] !== NEWLINE) {
        continue;
      }

      newlines.push(end);

      if (!this.isEscaped(start, end)) {
        break;
      }
    }

    return newlines;
  }

  private listBreaks(start: number, end: number): LineBreak[] {
    if (end === this.input.length - 1) {
      return [{ end, dropsSpace: false }];
    }

    if (end - start < LINE_LENGTH) {
      return [{ end, dropsSpace: true }];
    }

    const dropsSpace = this.isSpaceLikelyDropped(start, end);

    return [
      { end, dropsSpace },
      { end, dropsSpace: !dropsSpace },
    ];
  }

  private countStatementMatches({ start, newlinesBefore, end }: BreakChoice): number {
    const kept = newlinesBefore.map((at) => this.compareWithStatement(at, "\n"));
    const broken = this.isEscaped(start, end) ? this.compareWithStatement(end, " ") : 0;
    return kept.reduce((sum, matches) => sum + matches, broken);
  }

  private compareWithStatement(at: number, joint: string): number {
    const fits = this.isInStatement(at, joint);
    return fits === this.isInStatement(at, joint === " " ? "\n" : " ") ? 0 : fits ? 1 : -1;
  }

  private isInStatement(at: number, joint: string): boolean {
    const before = readTextBefore(this.input, at - 1);
    const after = readTextAfter(this.input, at + 1);

    const text = Buffer.concat([before, Buffer.from(joint), after]);

    return before.length + after.length > 0 && this.texts.some((part) => part.includes(text));
  }

  private isSpaceLikelyDropped(start: number, end: number): boolean {
    if (this.input.subarray(start + 1, end).includes(SPACE)) {
      return true;
    }

    const next = this.input.subarray(end + 1, end + 1 + LINE_LENGTH);
    const [first] = next;

    return this.isEscaped(start, end)
      ? !ESCAPED_BYTES.has(first)
      : FIELD_NAME.test(next.toString("latin1"));
  }

  private isEscaped(start: number, end: number): boolean {
    const inLine = countTrailingBackslashes(this.input.subarray(start, end));

    const before =
      inLine === end - start ? countTrailingBackslashes(this.dump.subarray(0, this.dumpLength)) : 0;

    return (inLine + before) % 2 === 1;
  }

  private applyBreak(line: Line, lineBreak: LineBreak): void {
    this.dumpLength =
      line.dumpStart + this.input.copy(this.dump, line.dumpStart, line.start, lineBreak.end);

    if (lineBreak.dropsSpace) {
      this.dump[this.dumpLength++] = SPACE;
    }

    this.verified = Math.min(this.verified, this.lines.length - 1);

    while (
      this.verified > 0 &&
      this.lines[this.verified - 1].dumpStart + LINE_LENGTH >= line.dumpStart
    ) {
      this.verified--;
    }
  }

  private checkLines(finished: boolean): boolean {
    for (; this.verified < this.lines.length; this.verified++) {
      const line = this.lines[this.verified];

      if (!finished && this.dumpLength <= line.dumpStart + LINE_LENGTH) {
        return true;
      }

      const lineBreak = line.breaks[line.choice];
      const end = line.dumpStart + lineBreak.end - line.start;
      const printed = formatLine(this.dump.subarray(0, this.dumpLength), line.dumpStart);

      if (printed.end !== end || printed.next !== end + (lineBreak.dropsSpace ? 1 : 0)) {
        return false;
      }
    }

    return true;
  }
}

function formatLine(dump: Buffer, start: number): PrintedLine {
  const end = start + LINE_LENGTH;

  if (end >= dump.length) {
    return { end: dump.length, next: dump.length };
  }

  if (dump[end] === SPACE) {
    return { end, next: end + 1 };
  }

  const space = dump.lastIndexOf(SPACE, end - 1);
  return space > start ? { end: space, next: space + 1 } : { end, next: end };
}

function countTrailingBackslashes(bytes: Buffer): number {
  let count = 0;
  while (bytes[bytes.length - 1 - count] === BACKSLASH) count++;
  return count;
}

function readTextBefore(bytes: Buffer, end: number): Buffer {
  let start = end;

  while (
    end - start < CONTEXT_LENGTH &&
    start > 0 &&
    bytes[start - 1] !== NEWLINE &&
    !(TOKEN_ENDS.has(bytes[start - 1]) && bytes[start - 2] !== BACKSLASH)
  ) {
    start--;
  }

  return removeBackslashes(bytes.subarray(start, end));
}

function readTextAfter(bytes: Buffer, start: number): Buffer {
  let end = start;

  while (end - start < CONTEXT_LENGTH && end < bytes.length && !TOKEN_ENDS.has(bytes[end])) {
    if (bytes[end] === BACKSLASH && bytes[end + 1] === NEWLINE) {
      break;
    }

    end += bytes[end] === BACKSLASH ? 2 : 1;
  }

  return removeBackslashes(bytes.subarray(start, Math.min(end, bytes.length)));
}

function removeBackslashes(bytes: Buffer): Buffer {
  return Buffer.from(bytes.toString("latin1").replace(/\\([^])/g, "$1"), "latin1");
}
