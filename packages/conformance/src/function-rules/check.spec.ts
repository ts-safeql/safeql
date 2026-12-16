import type { FunctionRule, OperatorRule } from "@ts-safeql/engine";
import { describe, expect, it } from "vitest";
import { SERVER_URL, runWithSetupDatabase } from "../test-database.ts";
import { checkFunctionRules } from "./check.ts";
import { resolveArgumentSamples } from "./samples.ts";

describe("checkFunctionRules", { skip: SERVER_URL === undefined }, () => {
  it("should cover each pg_catalog overload of its name with an every-overload entry", async () => {
    // ARRANGE
    const rule: FunctionRule = {
      id: "function-under-test",
      name: "lower",
      argTypes: "every-overload",
      result: "never-null",
      strict: true,
    };

    // ACT
    const report = await runCheckFunctionRules({ functionRules: [rule] });
    const targets = report.violations.map((violation) => violation.target).sort();

    // ASSERT
    expect(targets).toEqual(["lower(anymultirange)", "lower(anyrange)", "lower(text)"]);
  });

  it("should cover only its own signatures with a listed entry", async () => {
    // ARRANGE
    const rule: FunctionRule = {
      id: "function-under-test",
      name: "lower",
      argTypes: [["text"]],
      result: "never-null",
      strict: true,
    };

    // ACT
    const report = await runCheckFunctionRules({ functionRules: [rule] });
    const targets = report.violations.map((violation) => violation.target);

    // ASSERT
    expect(targets).toEqual(["lower(text)"]);
  });

  it("should name a listed signature the server does not have, so a typo fails the job", async () => {
    // ARRANGE
    const rule: FunctionRule = {
      id: "function-under-test",
      name: "lower",
      argTypes: [["text"], ["citext"]],
      result: "maybe-null",
      strict: true,
    };

    // ACT
    const report = await runCheckFunctionRules({ functionRules: [rule] });

    // ASSERT
    expect(report.violations).toEqual([
      {
        rule: "function-under-test",
        target: "lower(citext)",
        problem: "listed, but no such pg_catalog function",
      },
    ]);
  });

  it("should name an every-overload entry with no function at all", async () => {
    // ARRANGE
    const rule: FunctionRule = {
      id: "function-under-test",
      name: "nope",
      argTypes: "every-overload",
      result: "maybe-null",
      strict: true,
    };

    // ACT
    const report = await runCheckFunctionRules({ functionRules: [rule] });
    const targets = report.violations.map((violation) => violation.target);

    // ASSERT
    expect(targets).toEqual(["nope(...)"]);
  });

  it("should run a VARIADIC overload that needs two trailing elements", async () => {
    // ARRANGE
    const rule: FunctionRule = {
      id: "function-under-test",
      name: "json_build_object",
      argTypes: [["any"]],
      result: "never-null",
      strict: false,
    };

    // ACT
    const report = await runCheckFunctionRules({ functionRules: [rule] });

    // ASSERT
    expect(report.violations).toEqual([]);
  });

  it("should run every combination of small argument lists", async () => {
    // ARRANGE
    const rule: FunctionRule = {
      id: "function-under-test",
      name: "left",
      argTypes: [["text", "int4"]],
      result: "all-args",
      strict: true,
    };

    const texts = resolveArgumentSamples({ fn: "left", position: 0, type: "text" });
    const counts = resolveArgumentSamples({ fn: "left", position: 1, type: "int4" });

    // ACT
    const report = await runCheckFunctionRules({ functionRules: [rule] });

    // ASSERT
    expect(report.samples).toBe(texts.length * counts.length);
  });

  it("should run at most 160 combinations of large argument lists", async () => {
    // ARRANGE
    const rule: FunctionRule = {
      id: "function-under-test",
      name: "regexp_replace",
      argTypes: [["text", "text", "text", "text"]],
      result: "all-args",
      strict: true,
    };

    // ACT
    const report = await runCheckFunctionRules({ functionRules: [rule] });

    // ASSERT
    expect(report.samples).toBe(160);
  });

  it("should spread a capped sample over every value of the first argument", async () => {
    // ARRANGE
    const setup = `create function pg_catalog.check_last_first_null(text, text, text, text)
      returns text language sql strict immutable
      as $$ select nullif($1, '2020-01-01') $$;`;

    const rule: FunctionRule = {
      id: "function-under-test",
      name: "check_last_first_null",
      argTypes: [["text", "text", "text", "text"]],
      result: "all-args",
      strict: true,
    };

    // ACT
    const report = await runCheckFunctionRules({ setup, functionRules: [rule] });
    const problems = report.violations.map((violation) => violation.problem);

    // ASSERT
    expect(report.samples).toBe(160);

    expect(problems).toEqual([
      "all-args, but returned NULL for (('2020-01-01')::pg_catalog.text, ('A b,c')::pg_catalog.text, ('2020-01-01')::pg_catalog.text, ('2020-01-01')::pg_catalog.text)",
    ]);
  });
});

interface RunCheckFunctionRulesOptions {
  readonly setup?: string;
  readonly functionRules?: readonly FunctionRule[];
  readonly operatorRules?: readonly OperatorRule[];
}

function runCheckFunctionRules({
  setup = "",
  functionRules = [],
  operatorRules = [],
}: RunCheckFunctionRulesOptions) {
  return runWithSetupDatabase({
    name: "function-rules-test",
    setup,
    use: (db) => checkFunctionRules({ sql: db.sql, functionRules, operatorRules }),
  });
}
