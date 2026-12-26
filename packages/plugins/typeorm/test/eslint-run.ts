import { execFile } from "child_process";
import dedent from "dedent";
import fs from "fs";
import path from "path";

export type EslintConnection = Readonly<{ connectionUrl: string; databaseName: string }>;

/** Runs ESLint on the project's `src/query.ts` in a process of its own, and returns the first line of each message. */
export async function runEslint(project: string, connection: EslintConnection): Promise<string[]> {
  fs.writeFileSync(
    path.join(project, "lint.config.js"),
    dedent`
      import parser from "@typescript-eslint/parser";
      import safeql from "@ts-safeql/eslint-plugin/config";
      import typeorm from "@ts-safeql/plugin-typeorm";

      export default [
        {
          files: ["src/query.ts"],
          languageOptions: { parser, parserOptions: { projectService: true } },
        },
        safeql.configs.connections({
          connectionUrl: "${connection.connectionUrl}",
          databaseName: "${connection.databaseName}",
          plugins: [typeorm({ dataSource: "src/data-source.ts" })],
        }),
      ];
    `,
  );

  const eslint = path.join(__dirname, "../node_modules/eslint/bin/eslint.js");
  const args = [eslint, "--config", "lint.config.js", "--format", "json", "src/query.ts"];

  const output = await new Promise<string>((resolve, reject) => {
    execFile(process.execPath, args, { cwd: project }, (_, stdout, stderr) => {
      return stdout === "" ? reject(new Error(stderr)) : resolve(stdout);
    });
  });

  const results: { messages: { message: string }[] }[] = JSON.parse(output);

  return results.flatMap(({ messages }) => {
    return messages.map(({ message }) => {
      const [firstLine] = message.split("\n");
      return firstLine;
    });
  });
}
