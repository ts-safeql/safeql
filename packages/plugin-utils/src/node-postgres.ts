const ARRAYS_PG_DOES_NOT_PARSE = `
  bit varbit name citext xml hstore ltree tsvector tsquery jsonpath macaddr8
  box circle line lseg path polygon
  int4range int8range daterange tsrange tstzrange
  int4multirange int8multirange nummultirange datemultirange tsmultirange tstzmultirange
`;

/** The type overrides that fit what node-postgres returns and accepts by default, for a plugin's `connectionDefaults`. */
export const NODE_POSTGRES_TYPES = {
  ...Object.fromEntries(
    ARRAYS_PG_DOES_NOT_PARSE.trim()
      .split(/\s+/)
      .map((name) => [`_${name}`, { parameter: "string[]", return: "string" }]),
  ),
  "enum[]": "string",
  _numeric: { parameter: "string[]", return: "number[]" },
  json: { parameter: "string", return: "any" },
  jsonb: { parameter: "string", return: "any" },
  point: { parameter: "string", return: "{ x: number; y: number }" },
  circle: { parameter: "string", return: "{ x: number; y: number; radius: number }" },
  interval: {
    parameter: "IPostgresInterval",
    return: `{ years?: number; months?: number; days?: number; hours?: number; minutes?: number; seconds?: number; milliseconds?: number }`,
  },
};
