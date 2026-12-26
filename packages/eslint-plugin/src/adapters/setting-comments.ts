import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import { SqlTextScanner } from "./sql-text";

interface SettingComment {
  readonly text: string;
  readonly loc: TSESTree.SourceLocation;
}

export class SettingCommentReader {
  constructor(private readonly sourceCode: Readonly<TSESLint.SourceCode>) {}

  listComments({ quasis }: TSESTree.TemplateLiteral): readonly SettingComment[] {
    const written = quasis.filter(({ value }) => value.raw.includes("@safeql"));

    return written.flatMap(({ value, range: [quasiStart] }) => {
      return new SqlTextScanner(value.raw)
        .listLineComments()
        .filter(({ text }) => SETTING_COMMENT.test(text))
        .map(({ text, start }) => {
          const from = quasiStart + 1 + start;
          return { text, loc: this.getLocation(from, from + text.length) };
        });
    });
  }

  private getLocation(from: number, to: number): TSESTree.SourceLocation {
    return {
      start: this.sourceCode.getLocFromIndex(from),
      end: this.sourceCode.getLocFromIndex(to),
    };
  }
}

export function readMaxQueryVersions(comment: string): number | null {
  const [, digits] = MAX_QUERY_VERSIONS.exec(comment) ?? [];
  return digits === undefined ? null : Number(digits);
}

const SETTING_COMMENT = /^--\s*@safeql\b/;
const MAX_QUERY_VERSIONS = /^--\s*@safeql\s+maxQueryVersions\s*=\s*(\d+)\s*$/;
