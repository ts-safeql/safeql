import {
  checkSqlRule,
  ruleTester,
  setupCheckSqlRuleTester,
} from "../src/rules/check-sql/check-sql.test-utils";
import { describe } from "vitest";

const typeColumnTsTypeEntries = [
  ["id", "number"],
  ["text_column", "string"],
  ["varchar_column", "string"],
  ["char_column", "string"],
  ["int_column", "number"],
  ["smallint_column", "number"],
  ["bigint_column", "string"],
  ["decimal_column", "string"],
  ["numeric_column", "string"],
  ["real_column", "number"],
  ["double_column", "number"],
  ["serial_column", "number"],
  ["bigserial_column", "string"],
  ["boolean_column", "boolean"],
  ["date_column", "Date"],
  ["time_column", "string"],
  ["time_with_timezone_column", "string"],
  ["timestamp_column", "Date"],
  ["timestamp_with_timezone_column", "Date"],
  ["interval_column", "string"],
  ["uuid_column", "string"],
  ["json_column", "any"],
  ["jsonb_column", "any"],
  ["array_text_column", "string[]"],
  ["array_int_column", "number[]"],
  ["bytea_column", "any"],
  ["inet_column", "string"],
  ["cidr_column", "string"],
  ["macaddr_column", "string"],
  ["macaddr8_column", "string"],
  ["tsvector_column", "unknown"],
  ["tsquery_column", "unknown"],
  ["xml_column", "unknown"],
  ["point_column", "unknown"],
  ["line_column", "unknown"],
  ["lseg_column", "unknown"],
  ["box_column", "unknown"],
  ["path_column", "unknown"],
  ["polygon_column", "unknown"],
  ["circle_column", "unknown"],
  ["money_column", "number"],
  ["bit_column", "boolean"],
  ["bit_varying_column", "unknown"],
] as const;

const { connections, withConnection } = setupCheckSqlRuleTester();

describe("check-sql", () => {
  ruleTester.run("pg type to ts type check (inline type)", checkSqlRule, {
    valid: typeColumnTsTypeEntries.map(([colName, colType]) => ({
      name: `select ${colName} from table as ${colType} (inline type)`,
      options: withConnection(connections.withTag),
      code: `sql<{ ${colName}: ${colType} }>\`select ${colName} from all_types\``,
    })),
    invalid: [],
  });

  ruleTester.run("pg type to ts type check (type reference)", checkSqlRule, {
    valid: typeColumnTsTypeEntries.map(([colName, colType]) => ({
      name: `select ${colName} from table as ${colType} (using type reference)`,
      options: withConnection(connections.withTag),
      code: `
          type MyType = { ${colName}: ${colType} };
          sql<MyType>\`select ${colName} from all_types\`
        `,
    })),
    invalid: [],
  });
});
