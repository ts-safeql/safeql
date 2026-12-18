import { describe, expect, it } from "vitest";
import { toTsTypeName } from "./catalog";

const TS_TYPE_BY_PG_TYPE: Readonly<Record<string, string>> = {
  xml: "string",
  tsvector: "string",
  tsquery: "string",
  jsonpath: "string",
  varbit: "string",
  name: "string",
  record: "string",
  int2vector: "string",
  oidvector: "string",
  int4range: "string",
  int8range: "string",
  numrange: "string",
  daterange: "string",
  tsrange: "string",
  tstzrange: "string",
  int4multirange: "string",
  int8multirange: "string",
  nummultirange: "string",
  datemultirange: "string",
  tsmultirange: "string",
  tstzmultirange: "string",
  regclass: "string",
  regtype: "string",
  regproc: "string",
  regprocedure: "string",
  regoperator: "string",
  regconfig: "string",
  regdictionary: "string",
  regnamespace: "string",
  regrole: "string",
  regcollation: "string",
  aclitem: "string",
  cid: "string",
  xid: "string",
  xid8: "string",
  tid: "string",
  pg_lsn: "string",
  pg_snapshot: "string",
  txid_snapshot: "string",
  refcursor: "string",
  oid: "number",
};

describe("toTsTypeName", () => {
  it.each(Object.entries(TS_TYPE_BY_PG_TYPE))("should map %s to %s", (...row) => {
    // ARRANGE
    const [pgType, tsType] = row;

    // ACT
    const mapped = toTsTypeName(pgType);

    // ASSERT
    expect(mapped).toBe(tsType);
  });

  it("should not map a name found only on the object prototype", () => {
    // ACT
    const mapped = toTsTypeName("constructor");

    // ASSERT
    expect(mapped).toBeNull();
  });
});
