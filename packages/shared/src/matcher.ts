import { isGlobMatch } from "./glob";

export function doesMatchPattern(params: { pattern: string | { regex: string }; text: string }) {
  const { pattern, text } = params;

  if (typeof pattern === "string") {
    return isGlobMatch(pattern, text);
  }

  return new RegExp(`^${pattern.regex}$`).test(text);
}
