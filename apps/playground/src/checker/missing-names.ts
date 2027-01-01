import type { Linter } from "eslint/universal";
import ts from "typescript";

/** "Cannot find name 'x'", and the same with "Did you mean 'y'?". */
const MISSING_NAME_CODES = [2304, 2552];

/**
 * Web-platform globals that both the browser's worker and Node.js define, so a query that names one
 * reads the same in the page and in the tests. The worker's own extras, such as `name`, are left
 * out on purpose, so a typo like `${nme}` is still reported.
 */
const SHARED_GLOBALS = new Set([
  "globalThis",
  "console",
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
  "queueMicrotask",
  "structuredClone",
  "URL",
  "URLSearchParams",
  "TextEncoder",
  "TextDecoder",
  "fetch",
  "crypto",
  "performance",
]);

/** SafeQL skips a query when it doesn't know what the code calls, so the page says which names are missing. */
export function listMissingNames(program: ts.Program, fileName: string): Linter.LintMessage[] {
  const file = program.getSourceFile(fileName)!;

  return program
    .getSemanticDiagnostics(file)
    .filter(({ code }) => MISSING_NAME_CODES.includes(code))
    .flatMap(({ start = 0, length = 0, messageText }) => {
      const isGlobal = SHARED_GLOBALS.has(file.text.slice(start, start + length));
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
