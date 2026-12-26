import { describeError } from "./errors";

const EXTENSION_NAMES: Record<string, RegExp> = {
  "uuid-ossp": /\buuid_(generate_v\w+|nil|ns_\w+)\(/,
  citext: /\bcitext\b/,
  hstore: /\bhstore\b/,
  cube: /\bcube\b/,
  ltree: /\b(ltree|lquery|ltxtquery)\b/,
  postgis: /\b(geometry|geography)\b/,
  vector: /\b(vector|halfvec|sparsevec)\b/,
  btree_gist: /no default operator class for access method "gist"/,
};

export function findMissingExtension(error: unknown): string | undefined {
  const message = describeError(error);
  return Object.keys(EXTENSION_NAMES).find((name) => EXTENSION_NAMES[name].test(message));
}
