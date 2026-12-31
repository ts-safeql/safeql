import { randomUUID } from "crypto";
import type * as ts from "typescript";

/** A condition in the SQL that TypeORM built, and the code that it comes from. */
export type Condition = { start: number; end: number; text: string; node: ts.Expression };

export type MarkedText = { text: string; conditions: Condition[] };

/** Puts comments around the conditions of a query, to find them in the SQL that TypeORM builds. */
export class ConditionMarks {
  private readonly nodes: ts.Expression[] = [];
  private readonly id = randomUUID();
  private readonly pattern = new RegExp(`/\\*${this.id} (\\d+)\\*/ | /\\*${this.id}\\*/`, "g");

  add(condition: string, node: ts.Expression): string {
    const index = this.nodes.push(node) - 1;
    return `/*${this.id} ${index}*/ ${condition} /*${this.id}*/`;
  }

  /** Takes the comments out of the SQL. A condition in another one comes before it. */
  read(sql: string): MarkedText {
    const open: { start: number; node: ts.Expression }[] = [];
    const conditions: Condition[] = [];
    let text = "";
    let readTo = 0;

    for (const { 0: mark, 1: index, index: at } of sql.matchAll(this.pattern)) {
      text += sql.slice(readTo, at);
      readTo = at + mark.length;

      if (index !== undefined) {
        open.push({ start: text.length, node: this.nodes[Number(index)] });
        continue;
      }

      const condition = open.pop();

      if (condition) {
        const { start, node } = condition;
        conditions.push({ start, end: text.length, text: text.slice(start), node });
      }
    }

    text += sql.slice(readTo);
    return { text, conditions: conditions.map((each) => withNextWord(each, text)) };
  }
}

/** PostgreSQL reports a condition that ends too early at the word after it, or at the end of the query. */
function withNextWord(condition: Condition, query: string): Condition {
  const nextWord = query.slice(condition.end).search(/\S|$/);
  return { ...condition, end: condition.end + nextWord + 1 };
}
