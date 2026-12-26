import { type ChildProcess, execFile, type ExecFileException } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const PLUGIN_FOLDER = path.join(__dirname, "..");
const ESLINT_FOLDER = path.dirname(createRequire(import.meta.url).resolve("eslint/package.json"));

export type LintRun = Readonly<{ process: ChildProcess; messages: Promise<readonly string[]> }>;

export class EslintProject {
  readonly folder = fs.mkdtempSync(path.join(os.tmpdir(), "safeql-eslint-"));

  constructor(connection: Readonly<Record<string, unknown>>) {
    const scope = path.join(this.folder, "node_modules/@ts-safeql");
    fs.mkdirSync(scope, { recursive: true });
    fs.symlinkSync(PLUGIN_FOLDER, path.join(scope, "eslint-plugin"), "junction");
    this.write({ "package.json": '{ "type": "module" }' });
    this.configure(connection);
  }

  configure(connection: Readonly<Record<string, unknown>>) {
    const connections = JSON.stringify({ targets: [{ tag: "sql" }], ...connection });

    this.write({
      "eslint.config.js": `
        import safeql from "@ts-safeql/eslint-plugin/config";

        export default [{ files: ["src/*.ts"], ...safeql.configs.connections(${connections}) }];
      `,
    });
  }

  write(files: Readonly<Record<string, string>>) {
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(this.folder, name)), { recursive: true });
      fs.writeFileSync(path.join(this.folder, name), text);
    }
  }

  start(...options: readonly string[]): LintRun {
    const eslint = path.join(ESLINT_FOLDER, "bin/eslint.js");
    const args = [eslint, "--format", "json", ...options, "src"];
    const run = promisify(execFile)("node", args, { cwd: this.folder });
    const messages = run.catch(readFoundProblems).then(({ stdout }) => listMessages(stdout));
    return { process: run.child, messages };
  }

  run(...options: readonly string[]): Promise<readonly string[]> {
    return this.start(...options).messages;
  }
}

function readFoundProblems(failure: ExecFileException) {
  if (failure.code !== EXIT_CODE_WITH_PROBLEMS || failure.stdout === undefined) {
    throw failure;
  }

  return { stdout: failure.stdout };
}

const EXIT_CODE_WITH_PROBLEMS = 1;

function listMessages(output: string): string[] {
  const results: { messages: { message: string }[] }[] = JSON.parse(output);

  return results.flatMap(({ messages }) => {
    return messages.map(({ message }) => {
      const [firstLine] = message.split("\n");
      return firstLine;
    });
  });
}
