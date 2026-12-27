export interface SqlTextPart {
  readonly index: number;
  readonly sql: string;
  /** The number of a `$1`, `$2`, …, or 0 for the text between them. */
  readonly parameter: number;
}

const ESCAPE_PREFIX = /(?:^|[^\w$\u0080-\uffff])e$/i;

export class SqlTextScanner {
  constructor(private readonly text: string) {}

  replacePlaceholders(getReplacement: (position: number) => string): string {
    const { text } = this;
    let position = 0;
    let output = "";
    let cursor = 0;

    while (cursor < text.length) {
      const end = this.findOpaqueEnd(cursor);

      if (end !== null) {
        output += text.slice(cursor, end);
        cursor = end;
        continue;
      }

      if (text.startsWith("$N", cursor) && !/[A-Za-z0-9_]/.test(text[cursor + 2] ?? "")) {
        output += getReplacement(position);
        position += 1;
        cursor += 2;
        continue;
      }

      output += text[cursor];
      cursor += 1;
    }

    return output;
  }

  splitAtParameters(): readonly SqlTextPart[] {
    let index = 0;

    return this.hideOpaqueText()
      .split(/((?<![\w$\u0080-\uffff])\$\d+)/)
      .map((hidden, position) => {
        const sql = this.text.slice(index, index + hidden.length);
        const part = { index, sql, parameter: position % 2 === 1 ? Number(sql.slice(1)) : 0 };
        index += hidden.length;
        return part;
      });
  }

  hasSeveralStatements(): boolean {
    return /;[\s;]*[^\s;]/.test(this.hideOpaqueText());
  }

  private hideOpaqueText(): string {
    const { text } = this;
    let output = "";

    while (output.length < text.length) {
      const cursor = output.length;
      const end = this.findOpaqueEnd(cursor);
      output += end === null ? text[cursor] : " ".repeat(end - cursor);
    }

    return output;
  }

  listLineComments(): readonly { readonly text: string; readonly start: number }[] {
    const comments = [];
    let cursor = 0;

    while (cursor < this.text.length) {
      const end = this.findOpaqueEnd(cursor);

      if (end !== null && this.text.startsWith("--", cursor)) {
        comments.push({ text: this.text.slice(cursor, end), start: cursor });
      }

      cursor = end ?? cursor + 1;
    }

    return comments;
  }

  private findOpaqueEnd(cursor: number): number | null {
    const { text } = this;
    const [dollarQuote] = /^\$[A-Za-z_][A-Za-z0-9_]*?\$|^\$\$/.exec(text.slice(cursor)) ?? [];

    if (dollarQuote) {
      return this.findDelimiterEnd(dollarQuote, cursor + dollarQuote.length);
    }

    if (text.startsWith("--", cursor)) {
      return this.findLineEnd(cursor + 2);
    }

    if (text.startsWith("/*", cursor)) {
      return this.findBlockCommentEnd(cursor);
    }

    const quote = text[cursor];

    switch (quote) {
      case "'":
      case '"':
        return this.findQuotedEnd(cursor, quote);
      default:
        return null;
    }
  }

  private findDelimiterEnd(delimiter: string, from: number): number {
    const at = this.text.indexOf(delimiter, from);
    return at === -1 ? this.text.length : at + delimiter.length;
  }

  private findBlockCommentEnd(start: number): number {
    let depth = 0;

    for (const { 0: mark, index } of this.text.slice(start).matchAll(/\/\*|\*\//g)) {
      depth += mark === "/*" ? 1 : -1;

      if (depth === 0) {
        return start + index + mark.length;
      }
    }

    return this.text.length;
  }

  private findLineEnd(from: number): number {
    const at = this.text.indexOf("\n", from);
    return at === -1 ? this.text.length : at;
  }

  private findQuotedEnd(start: number, quote: string): number {
    const { text } = this;
    const hasEscapes =
      quote === "'" && ESCAPE_PREFIX.test(text.slice(Math.max(start - 2, 0), start));
    let cursor = start + 1;

    while (cursor < text.length) {
      if (text[cursor] !== quote) {
        cursor += hasEscapes && text[cursor] === "\\" ? 2 : 1;
        continue;
      }

      if (text[cursor + 1] !== quote) {
        return cursor + 1;
      }

      cursor += 2;
    }

    return text.length;
  }
}
