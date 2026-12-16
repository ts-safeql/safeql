import type * as TypeScriptEstree from "@typescript-eslint/typescript-estree";
import { createRequire } from "node:module";
import type * as TypeScript from "typescript";

const require = createRequire(import.meta.url);

export const TS = loadOnFirstUse<typeof TypeScript>("typescript");

export const TSEstree = loadOnFirstUse<typeof TypeScriptEstree>(
  "@typescript-eslint/typescript-estree",
);

function loadOnFirstUse<T extends object>(id: string): T {
  let loaded: T | undefined;
  return new Proxy({} as T, { get: (_, key) => Reflect.get((loaded ??= require(id) as T), key) });
}
