import { z } from "zod";

const object = z.custom<Record<string, unknown>>((value) => {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date) &&
    !Buffer.isBuffer(value)
  );
});

export function parseObject(value: unknown) {
  return object.safeParse(value).data;
}
