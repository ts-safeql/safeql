import { parseArgs } from "node:util";
import { functionRules, operatorRules } from "@ts-safeql/engine";
import { ConformanceServerHandle } from "../src/db.ts";
import { checkFunctionRules } from "../src/function-rules/check.ts";

const { values } = parseArgs({ options: { url: { type: "string" } } });
const url = values.url ?? process.env.CONFORMANCE_DATABASE_URL;

if (url === undefined) {
  console.error("pass --url or set CONFORMANCE_DATABASE_URL");
  process.exit(2);
}

const server = ConformanceServerHandle.open({ url, env: process.env, poolSize: 1 });
const sql = server.admin;

try {
  const [{ version }] = await sql<
    { version: string }[]
  >`select current_setting('server_version') as version`;

  const report = await checkFunctionRules({ sql, functionRules, operatorRules });

  for (const violation of report.violations) {
    console.error(`${violation.rule} ${violation.target}: ${violation.problem}`);
  }

  console.log(
    `function rules on PostgreSQL ${version}: ${report.overloads} overloads, ${report.samples} samples, ${report.violations.length} violations`,
  );

  process.exitCode = report.violations.length === 0 ? 0 : 1;
} finally {
  await server.close();
}
