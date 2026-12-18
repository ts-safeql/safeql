import { typescript as TS } from "@ts-safeql/plugin-utils";
import type { ParserServices, ParserServicesWithTypeInformation } from "@typescript-eslint/utils";

export function hasParserServicesWithTypeInformation(
  parser: Partial<ParserServices> | undefined,
): parser is ParserServicesWithTypeInformation {
  return parser !== undefined && parser.program !== null && parser.program !== undefined;
}

/** Throws when the parser's types carry the flag numbers of another TypeScript version, which would misread every type. */
export function assertSameTypeScript({ program }: ParserServicesWithTypeInformation) {
  if (program.getTypeChecker().getStringType().flags !== TS.TypeFlags.String) {
    throw new Error(
      `SafeQL loads TypeScript ${TS.version}, but the ESLint parser loads a different version. Install a single version. "npm ls typescript" lists the installed ones.`,
    );
  }
}
