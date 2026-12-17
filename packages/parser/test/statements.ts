export function splitStatements(text: string): string[] {
  return new StatementSplitter(text).split();
}

const ROUTINE =
  /^(?:\s|--[^\n]*\n|\/\*[^]*?\*\/)*create\s+(or\s+replace\s+)?(function|procedure)\b/i;

const COPY_FROM_STDIN = /^(?:\s|--[^\n]*\n|\/\*[^]*?\*\/)*copy\b[^;]*\bfrom\s+stdin\b/i;
const DOLLAR_TAG = /^\$([A-Za-z_\u0080-￿][\w\u0080-￿]*)?\$/;
const WORD = /^[A-Za-z_][\w$]*/;

class StatementSplitter {
  private readonly text: string;
  private readonly statements: string[] = [];
  private position = 0;
  private start = 0;
  private depth = 0;
  private blockDepth = 0;

  constructor(text: string) {
    this.text = text;
  }

  split(): string[] {
    while (this.position < this.text.length) {
      if (
        this.isAtLineStart() &&
        this.isBlank(this.start, this.position) &&
        this.text[this.position] === "\\"
      ) {
        this.readLine();
        this.start = this.position;
        continue;
      }

      this.readNext();
    }

    this.closeStatement(this.text.length);
    return this.statements;
  }

  private readNext(): void {
    const text = this.text;
    const char = text[this.position];
    const next = text[this.position + 1];

    switch (char) {
      case "-":
        if (next === "-") {
          this.readLine();
          return;
        }

        break;
      case "/":
        if (next === "*") {
          this.readBlockComment();
          return;
        }

        break;
      case "'":
        this.readQuoted("'", this.isEscapeString());
        return;
      case '"':
        this.readQuoted('"', false);
        return;
      case "$":
        if (this.readDollarQuote()) {
          return;
        }

        break;
      case "(":
      case "[":
        this.depth++;
        this.position++;
        return;
      case ")":
      case "]":
        this.depth = Math.max(0, this.depth - 1);
        this.position++;
        return;
      case ";":
        if (this.depth === 0 && this.blockDepth === 0) {
          this.position++;
          this.closeStatement(this.position);
          return;
        }

        break;
      case "\\": {
        const end = this.position;
        this.readLine();
        this.closeStatement(end);
        return;
      }
    }

    if (WORD.test(text.slice(this.position, this.position + 1)) && !this.isAfterWordCharacter()) {
      this.readWord();
    } else {
      this.position++;
    }
  }

  private closeStatement(end: number): void {
    const statement = this.text.slice(this.start, end);

    if (!this.isBlank(this.start, end)) {
      this.statements.push(statement.trim());
    }

    this.start = this.position;
    this.depth = 0;
    this.blockDepth = 0;

    if (COPY_FROM_STDIN.test(statement)) {
      this.readCopyData();
    }
  }

  private readCopyData(): void {
    this.readLine();

    while (this.position < this.text.length) {
      const lineEnd = this.findLineEnd();
      const line = this.text.slice(this.position, lineEnd);
      this.position = Math.min(this.text.length, lineEnd + 1);

      if (line === "\\.") {
        break;
      }
    }

    this.start = this.position;
  }

  private readWord(): void {
    const [word] = WORD.exec(this.text.slice(this.position))!;
    this.position += word.length;
    const lower = word.toLowerCase();

    if (!ROUTINE.test(this.text.slice(this.start, this.position))) {
      return;
    }

    if (lower === "begin") {
      this.blockDepth++;
    } else if (lower === "case" && this.blockDepth > 0) {
      this.blockDepth++;
    } else if (lower === "end" && this.blockDepth > 0) {
      this.blockDepth--;
    }
  }

  private isAfterWordCharacter(): boolean {
    return this.position > 0 && /[\w$]/.test(this.text[this.position - 1]);
  }

  private isEscapeString(): boolean {
    return (
      /[eE]/.test(this.text[this.position - 1] ?? "") &&
      !/[\w$]/.test(this.text[this.position - 2] ?? "")
    );
  }

  private readQuoted(quote: string, backslashEscapes: boolean): void {
    this.position++;

    while (this.position < this.text.length) {
      const char = this.text[this.position];

      if (backslashEscapes && char === "\\") {
        this.position += 2;
      } else if (char === quote && this.text[this.position + 1] === quote) {
        this.position += 2;
      } else if (char === quote) {
        this.position++;
        return;
      } else {
        this.position++;
      }
    }
  }

  private readDollarQuote(): boolean {
    if (this.isAfterWordCharacter()) {
      return false;
    }

    const match = DOLLAR_TAG.exec(this.text.slice(this.position));

    if (match === null) {
      return false;
    }

    const [tag] = match;

    const close = this.text.indexOf(tag, this.position + tag.length);
    this.position = close === -1 ? this.text.length : close + tag.length;
    return true;
  }

  private readBlockComment(): void {
    let nesting = 0;

    while (this.position < this.text.length) {
      if (this.text.startsWith("/*", this.position)) {
        nesting++;
        this.position += 2;
      } else if (this.text.startsWith("*/", this.position)) {
        nesting--;
        this.position += 2;

        if (nesting === 0) {
          return;
        }
      } else {
        this.position++;
      }
    }
  }

  private readLine(): void {
    this.position = Math.min(this.text.length, this.findLineEnd() + 1);
  }

  private findLineEnd(): number {
    const end = this.text.indexOf("\n", this.position);
    return end === -1 ? this.text.length : end;
  }

  private isAtLineStart(): boolean {
    return this.position === 0 || this.text[this.position - 1] === "\n";
  }

  private isBlank(start: number, end: number): boolean {
    return this.text.slice(start, end).trim() === "";
  }
}
