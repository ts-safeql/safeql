import type { Linter } from "eslint/universal";
import ts from "typescript";

/** "Cannot find name 'x'", and the same with "Did you mean 'y'?". */
const MISSING_NAME_CODES = [2304, 2552];

/** SafeQL skips a query when it doesn't know what the code calls, so the page says which names are missing. */
export function listMissingNames(program: ts.Program, fileName: string): Linter.LintMessage[] {
  const file = program.getSourceFile(fileName)!;

  return program
    .getSemanticDiagnostics(file)
    .filter(({ code }) => MISSING_NAME_CODES.includes(code))
    .flatMap(({ start = 0, length = 0, messageText }) => {
      const isGlobal = file.text.slice(start, start + length) in globalThis;
      const from = file.getLineAndCharacterOfPosition(start);
      const to = file.getLineAndCharacterOfPosition(start + length);

      const message: Linter.LintMessage = {
        ruleId: null,
        severity: 2,
        message: ts.flattenDiagnosticMessageText(messageText, "\n"),
        line: from.line + 1,
        column: from.character + 1,
        endLine: to.line + 1,
        endColumn: to.character + 1,
      };

      return isGlobal ? [] : [message];
    });
}
