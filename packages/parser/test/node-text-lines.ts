export function unwrapNodeText(detail: Uint8Array): string[] {
  return new LineJoiner(Buffer.from(detail)).join();
}

const LINE_LENGTH = 78;
const MAX_READINGS = 4096;
const UNWRAP_ERROR = "the node text cannot be unwrapped into what PostgreSQL printed";
const NEWLINE = 0x0a;
const SPACE = 0x20;
const BACKSLASH = 0x5c;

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

class LineJoiner {
  private readonly input: Buffer;
  private readonly dump: Buffer;
  private readonly lines: Line[] = [];
  private readonly readings = new Set<string>();
  private dumpLength = 0;
  private verified = 0;

  constructor(input: Buffer) {
    this.input = input;
    this.dump = Buffer.alloc(input.length);
  }

  join(): string[] {
    const lines = this.input.toString("latin1").split("\n");

    if (lines.some((line) => line.length > LINE_LENGTH)) {
      throw new Error(UNWRAP_ERROR);
    }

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
        this.addReading();
      } else {
        this.openLine(lineBreak.end + 1);
      }
    }

    if (this.readings.size === 0) {
      throw new Error(UNWRAP_ERROR);
    }

    return [...this.readings];
  }

  private addReading(): void {
    this.readings.add(this.dump.toString("utf8", 0, this.dumpLength));

    if (this.readings.size > MAX_READINGS) {
      throw new Error(`the node text unwraps into more than ${MAX_READINGS} readings`);
    }
  }

  private openLine(start: number): void {
    const breaks = this.findNewlines(start).flatMap((end) => this.listBreaks(start, end));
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

    return [
      { end, dropsSpace: true },
      { end, dropsSpace: false },
    ];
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
