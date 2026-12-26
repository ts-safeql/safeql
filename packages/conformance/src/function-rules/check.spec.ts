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

  it("should try only the listed fields as the first argument", async () => {
    // ARRANGE
    const rule: FunctionRule = {
      id: "function-under-test",
      name: "date_part",
      argTypes: [["text", "timestamptz"]],
      result: "all-args",
      strict: true,
    };

    // ACT
    const [unbounded, bounded] = await Promise.all([
      runCheckFunctionRules({ functionRules: [{ ...rule, fields: ["epoch", "year"] }] }),
      runCheckFunctionRules({ functionRules: [{ ...rule, fields: ["epoch", "hour"] }] }),
    ]);

    // ASSERT
    expect(unbounded.violations).toEqual([]);

    expect(bounded.violations).toEqual([
      {
        rule: "function-under-test",
        target: "date_part(text, timestamptz)",
        problem: expect.stringContaining("returned NULL for (('hour')::pg_catalog.text"),
      },
    ]);
  });

  it("should skip a rule for a function that only a newer server has", async () => {
    // ARRANGE
    const rule: FunctionRule = {
      id: "function-under-test",
      name: "nope",
      argTypes: [[]],
      result: "never-null",
      strict: false,
    };

    // ACT
    const [newer, older] = await Promise.all([
      runCheckFunctionRules({ functionRules: [{ ...rule, since: 99 }] }),
      runCheckFunctionRules({ functionRules: [{ ...rule, since: 16 }] }),
    ]);

    // ASSERT
    expect(newer.violations).toEqual([]);
    expect(older.violations).toHaveLength(1);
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

  it("should sample an all-args entry over non-null arguments only", async () => {
    // ARRANGE
    const rule: FunctionRule = {
      id: "function-under-test",
      name: "lower",
      argTypes: [["text"]],
      result: "all-args",
      strict: true,
    };

    // ACT
    const report = await runCheckFunctionRules({ functionRules: [rule] });

    // ASSERT
    expect(report.violations).toEqual([]);
  });

  it("should sample a never-null entry with NULL in every position", async () => {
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
    const problems = report.violations.map((violation) => violation.problem);

    // ASSERT
    expect(problems).toEqual(["never-null, but returned NULL for (NULL::text)"]);
  });

  it("should sample a first-arg entry with a non-null first argument", async () => {
    // ARRANGE
    const rule: FunctionRule = {
      id: "function-under-test",
      name: "concat_ws",
      argTypes: "every-overload",
      result: "first-arg",
      strict: false,
    };

    // ACT
    const report = await runCheckFunctionRules({ functionRules: [rule] });

    // ASSERT
    expect(report.violations).toEqual([]);
  });

  it("should sample a first-arg entry with NULL in its other arguments", async () => {
    // ARRANGE
    const rule: FunctionRule = {
      id: "function-under-test",
      name: "left",
      argTypes: [["text", "int4"]],
      result: "first-arg",
      strict: true,
    };

    // ACT
    const report = await runCheckFunctionRules({ functionRules: [rule] });
    const problems = report.violations.map((violation) => violation.problem);

    // ASSERT
    expect(problems).toEqual([
      "first-arg, but returned NULL for (('')::pg_catalog.text, NULL::int4)",
    ]);
  });

  it("should sample an any-arg entry with at least one non-null argument", async () => {
    // ARRANGE
    const rule: FunctionRule = {
      id: "function-under-test",
      name: "array_cat",
      argTypes: "every-overload",
      result: "any-arg",
      strict: false,
    };

    // ACT
    const report = await runCheckFunctionRules({ functionRules: [rule] });

    // ASSERT
    expect(report.violations).toEqual([]);
  });

  it("should report a NULL an any-arg entry returns for a mix of values and NULLs", async () => {
    // ARRANGE
    const setup = `create function pg_catalog.check_mixed_null(int4, int4) returns int4
      language sql immutable as $$ select case when ($1 is null) = ($2 is null) then 1 end $$;`;

    const rule: FunctionRule = {
      id: "function-under-test",
      name: "check_mixed_null",
      argTypes: [["int4", "int4"]],
      result: "any-arg",
      strict: false,
    };

    // ACT
    const report = await runCheckFunctionRules({ setup, functionRules: [rule] });
    const problems = report.violations.map((violation) => violation.problem);

    // ASSERT
    expect(problems).toEqual(["any-arg, but returned NULL for ((0)::pg_catalog.int4, NULL::int4)"]);
  });

  it("should report a NULL in a later row of a set-returning function", async () => {
    // ARRANGE
    const setup = `create function pg_catalog.check_second_row_null(int4) returns setof int4
      language sql strict immutable as $$ values (1), (null::int4) $$;`;

    const rule: FunctionRule = {
      id: "function-under-test",
      name: "check_second_row_null",
      argTypes: [["int4"]],
      result: "all-args",
      strict: true,
    };

    // ACT
    const report = await runCheckFunctionRules({ setup, functionRules: [rule] });
    const problems = report.violations.map((violation) => violation.problem);

    // ASSERT
    expect(problems).toEqual(["all-args, but returned NULL for ((0)::pg_catalog.int4)"]);
  });

  it("should report a NULL returned for non-null arguments of an all-args entry", async () => {
    // ARRANGE
    const rule: FunctionRule = {
      id: "function-under-test",
      name: "regexp_match",
      argTypes: [["text", "text"]],
      result: "all-args",
      strict: true,
    };

    // ACT
    const report = await runCheckFunctionRules({ functionRules: [rule] });

    // ASSERT
    expect(report.violations).toEqual([
      {
        rule: "function-under-test",
        target: "regexp_match(text, text)",
        problem: "all-args, but returned NULL for (('')::pg_catalog.text, ('a')::pg_catalog.text)",
      },
    ]);
  });

  it("should never judge the NULLs of a maybe-null entry", async () => {
    // ARRANGE
    const rule: FunctionRule = {
      id: "function-under-test",
      name: "regexp_match",
      argTypes: [["text", "text"]],
      result: "maybe-null",
      strict: true,
    };

    // ACT
    const report = await runCheckFunctionRules({ functionRules: [rule] });

    // ASSERT
    expect(report.violations).toEqual([]);
  });

  it("should report an entry marked strict whose function is not", async () => {
    // ARRANGE
    const rule: FunctionRule = {
      id: "function-under-test",
      name: "concat_ws",
      argTypes: "every-overload",
      result: "first-arg",
      strict: true,
    };

    // ACT
    const report = await runCheckFunctionRules({ functionRules: [rule] });
    const problems = report.violations.map((violation) => violation.problem);

    // ASSERT
    expect(problems).toEqual(["marked strict, but not proisstrict"]);
  });

  it("should report an overload no sample exercises, so an untested class never passes", async () => {
    // ARRANGE
    const failing: FunctionRule = {
      id: "function-under-test",
      name: "regclass",
      argTypes: [["text"]],
      result: "all-args",
      strict: true,
    };

    const untyped: FunctionRule = {
      id: "function-under-test",
      name: "regtypeout",
      argTypes: [["regtype"]],
      result: "all-args",
      strict: true,
    };

    // ACT
    const report = await runCheckFunctionRules({ functionRules: [failing, untyped] });
    const problems = report.violations.map((violation) => violation.problem);

    // ASSERT
    expect(problems).toEqual([
      "never ran: every sample raised an error",
      "no argument samples for regtype",
    ]);
  });

  it("should report a built-in operator in a strict group whose function is not strict", async () => {
    // ARRANGE
    const operatorRules: OperatorRule[] = [
      { id: "concat-under-test", names: ["||"], result: "all-args", strict: true },
      { id: "comparison-under-test", names: ["="], result: "all-args", strict: false },
    ];

    // ACT
    const report = await runCheckFunctionRules({ operatorRules });
    const targets = report.violations.map((violation) => violation.target);

    // ASSERT
    expect(targets).toEqual([
      "anycompatiblearray || anycompatible",
      "anycompatible || anycompatiblearray",
      "anycompatiblearray || anycompatiblearray",
    ]);
  });

  it("should report a built-in operator that returns NULL for non-null operands", async () => {
    // ARRANGE
    const operatorRules: OperatorRule[] = [
      { id: "distance-under-test", names: ["<->"], result: "all-args", strict: true },
      { id: "match-under-test", names: ["@@", "@?"], result: "all-args", strict: true },
    ];

    // ACT
    const report = await runCheckFunctionRules({ operatorRules });
    const targets = report.violations.map((violation) => violation.target);

    // ASSERT
    expect(targets).toEqual(["path <-> path", "jsonb @? jsonpath", "jsonb @@ jsonpath"]);
  });

  it("should check an operator only with the first rule that takes its operand types", async () => {
    // ARRANGE
    const operatorRules: OperatorRule[] = [
      {
        id: "path-distance-under-test",
        names: ["<->"],
        result: "maybe-null",
        strict: true,
        operandTypes: ["path"],
      },
      { id: "distance-under-test", names: ["<->"], result: "all-args", strict: true },
    ];

    // ACT
    const report = await runCheckFunctionRules({ operatorRules });

    // ASSERT
    expect(report.violations).toEqual([]);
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
