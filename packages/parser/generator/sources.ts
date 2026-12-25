import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type Input, POSTGRES_TAG } from "./inputs.ts";

export const CACHE = path.resolve(
  import.meta.dirname,
  "../node_modules/.cache/postgres",
  POSTGRES_TAG,
);

export function readInput(input: Input): string {
  const file = path.join(CACHE, input.path);

  if (!existsSync(file)) {
    const url = `https://raw.githubusercontent.com/postgres/postgres/${POSTGRES_TAG}/${input.path}`;
    const body = execFileSync("curl", ["-sfL", "--retry", "3", url]);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, body);
  }

  return readFileSync(file, "utf8");
}

export function readCheckedInput(input: Input): string {
  const text = readInput(input);
  const hash = hashText(text);

  if (hash !== input.sha256) {
    throw new Error(`${input.path} has sha256 ${hash}, expected ${input.sha256}`);
  }

  return text;
}

export function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
