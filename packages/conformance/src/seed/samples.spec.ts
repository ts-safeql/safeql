import { expect, it } from "vitest";
import { type ColumnType, buildArrayValues } from "./samples.ts";

it("should fill an array column with and without a NULL beside its values", () => {
  // ARRANGE
  const column: ColumnType = {
    type: "public.codes",
    category: "A",
    kind: "b",
    base: "_int4",
    isArray: true,
    element: "int4",
    labels: [],
  };

  // ACT
  const values = buildArrayValues(column, ["1", "0"]);

  // ASSERT
  expect(values).toEqual([
    "array[]::int4[]::public.codes",
    "array[1]::int4[]::public.codes",
    "array[1, 0]::int4[]::public.codes",
    "array[1, NULL]::int4[]::public.codes",
    "array[1, 0, NULL]::int4[]::public.codes",
    "array[NULL]::int4[]::public.codes",
  ]);
});
