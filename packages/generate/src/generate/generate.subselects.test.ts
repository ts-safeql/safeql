import { test } from "vitest";
import { setupGenerateTest } from "./generate.test-setup";

const testQuery = setupGenerateTest();

test("select exists(subselect)", async () => {
  await testQuery({
    query: `SELECT EXISTS(SELECT 1 FROM member)`,
    expected: [["exists", { kind: "type", value: "boolean", type: "bool" }]],
  });
});

test("select from subselect with an alias", async () => {
  await testQuery({
    query: `SELECT subselect.id FROM (SELECT * FROM member) AS subselect`,
    expected: [["id", { kind: "type", value: "number", type: "int4" }]],
  });
});

test("select from subselect with a join", async () => {
  await testQuery({
    query: `
    SELECT member.first_name
    FROM
      (SELECT 1 as id) as subselect1
        LEFT JOIN member ON subselect1.id = member.id
    `,
    expected: [
      [
        "first_name",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select alias from subselect", async () => {
  await testQuery({
    query: `
      SELECT x.*
      FROM (
        SELECT member.id IS NOT NULL AS test
        FROM member
      ) x
    `,
    expected: [["test", { kind: "type", type: "bool", value: "boolean" }]],
  });
});

test("select cols from function range", async () => {
  await testQuery({
    query: `
      SELECT
        a.id,
        t.metadata IS NOT NULL AS "exists"
      FROM
        UNNEST(ARRAY[1, 2]) AS a(id)
        LEFT JOIN (
          VALUES (1, 'foo'), (2, null)
        ) AS t(id, metadata) ON t.id = a.id;
    `,
    expected: [
      [
        "id",
        {
          kind: "union",
          value: [
            { kind: "type", type: "int4", value: "number" },
            { kind: "type", type: "null", value: "null" },
          ],
        },
      ],
      ["exists", { kind: "type", type: "bool", value: "boolean" }],
    ],
    unknownColumns: ["id"], // TODO: `ast-get-source` needs to be refactored to handle this case
  });
});

test("select from cte with coalesce", async () => {
  await testQuery({
    query: `
      WITH t AS (select * from member)
      SELECT coalesce(t.id) FROM t
    `,
    expected: [["coalesce", { kind: "type", type: "int4", value: "number" }]],
  });
});

test("select unaliased coalesce expression through cte", async () => {
  await testQuery({
    query: `
      WITH t AS (
        SELECT coalesce(first_name, 'unknown')
        FROM member
      )
      SELECT t.coalesce
      FROM t
    `,
    expected: [["coalesce", { kind: "type", type: "text", value: "string" }]],
  });
});

test("select unaliased greatest expression through cte", async () => {
  await testQuery({
    query: `
      WITH t AS (
        SELECT greatest(id, 0)
        FROM member
      )
      SELECT t.greatest
      FROM t
    `,
    expected: [["greatest", { kind: "type", type: "int4", value: "number" }]],
  });
});

test("left join nullable column stays nullable through cte", async () => {
  await testQuery({
    query: `
      WITH
        selected_records AS (
          SELECT
            pg_description.description
          FROM
            pg_class
            LEFT JOIN pg_description ON FALSE
        )
      SELECT
        selected_records.description
      FROM
        selected_records
    `,
    expected: [
      [
        "description",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("multiple with statements that depend on each other", async () => {
  await testQuery({
    query: `
      WITH
        a AS (SELECT id from member),
        b AS (SELECT a.* FROM a)
      SELECT * FROM b
    `,
    expected: [["id", { kind: "type", type: "int4", value: "number" }]],
    unknownColumns: ["id"],
  });
});

test("multiple subselects that depend on each other", async () => {
  await testQuery({
    query: `
      SELECT * FROM (
        SELECT * FROM (
          SELECT id FROM member
        ) a
      ) b
    `,
    unknownColumns: ["id"],
    expected: [["id", { kind: "type", type: "int4", value: "number" }]],
  });
});

test("with select from inner join and left join", async () => {
  await testQuery({
    query: `
      WITH x AS (SELECT * FROM member)
      SELECT x.id, team.name, coalesce(team.name, 'Unknown')
      FROM X
        INNER JOIN member_team ON x.id = member_team.member_id
        LEFT JOIN team ON member_team.team_id = team.id
    `,
    expected: [
      ["id", { kind: "type", type: "int4", value: "number" }],
      [
        "name",
        {
          kind: "union",
          value: [
            { kind: "type", type: "text", value: "string" },
            { kind: "type", type: "null", value: "null" },
          ],
        },
      ],
      ["coalesce", { kind: "type", type: "text", value: "string" }],
    ],
  });
});

test("select colref and const from left joined using col", async () => {
  await testQuery({
    query: `
      WITH cte AS (SELECT e.id AS id, 'value' AS value FROM employee AS e)
      SELECT cte.value, data
      FROM employee AS e
        LEFT JOIN cte USING (id);
    `,
    expected: [
      [
        "value",
        {
          kind: "literal",
          value: "'value'",
          base: { kind: "type", value: "string", type: "text" },
        },
      ],
      [
        "data",
        {
          kind: "type",
          type: "jsonb",
          value: "Data[]",
        },
      ],
    ],
  });
});

test("select col expr from subselect", async () => {
  await testQuery({
    schema: `
      CREATE TABLE tbl (id integer)
    `,
    query: `SELECT x.* FROM (SELECT tbl.id IS NOT NULL AS boolcol FROM tbl) x`,
    expected: [["boolcol", { kind: "type", type: "bool", value: "boolean" }]],
  });
});

test("select nullable case when as tbl.col from subselect", async () => {
  await testQuery({
    schema: `CREATE TABLE my_table (value TEXT NOT NULL)`,
    query: `
      SELECT sub.value
      FROM (
        SELECT CASE WHEN (1 = 1) THEN my_table.value ELSE NULL END AS value FROM my_table
      ) AS sub;
    `,
    expected: [
      [
        "value",
        {
          kind: "union",
          value: [
            { kind: "type", type: "text", value: "string" },
            { kind: "type", type: "null", value: "null" },
          ],
        },
      ],
    ],
  });
});

test("select case when as tbl.col from subselect", async () => {
  await testQuery({
    schema: `CREATE TABLE my_table (value TEXT NOT NULL, another_value TEXT NOT NULL)`,
    query: `
      SELECT sub.value
      FROM (
        SELECT CASE WHEN (1 = 1) THEN my_table.value ELSE my_table.another_value END AS value FROM my_table
      ) AS sub;
    `,
    expected: [["value", { kind: "type", type: "text", value: "string" }]],
  });
});

test("select case when as col from subselect", async () => {
  await testQuery({
    schema: `CREATE TABLE my_table (value TEXT NOT NULL, another_value TEXT NOT NULL)`,
    query: `
      SELECT value
      FROM (
        SELECT CASE WHEN (1 = 1) THEN my_table.value ELSE my_table.another_value END AS value FROM my_table
      ) AS sub;
    `,
    expected: [["value", { kind: "type", type: "text", value: "string" }]],
  });
});

test("select col.tbl from cte with array agg and col filter", async () => {
  await testQuery({
    schema: `CREATE TABLE my_table (col INTEGER NOT NULL);`,
    query: `
      WITH x as (
        SELECT
          array_agg(DISTINCT my_table.col) AS col1,
          array_agg(DISTINCT my_table.col) FILTER (WHERE my_table.col > 10) AS col2
        FROM my_table
      )
      SELECT
        x.col1,
        x.col2
      FROM x
    `,
    expected: [
      [
        "col1",
        {
          kind: "union",
          value: [
            {
              kind: "array",
              value: { kind: "type", type: "int4", value: "number" },
            },
            { kind: "type", type: "null", value: "null" },
          ],
        },
      ],
      [
        "col2",
        {
          kind: "union",
          value: [
            { kind: "array", value: { kind: "type", type: "int4", value: "number" } },
            { kind: "type", type: "null", value: "null" },
          ],
        },
      ],
    ],
  });
});

test("select alias.* from values with column aliases, then another column", async () => {
  await testQuery({
    query: `SELECT v.*, true AS z FROM (VALUES (1, 'a')) v (a, b)`,
    unknownColumns: ["a", "b"],
    expected: [
      [
        "a",
        {
          kind: "union",
          value: [
            { kind: "type", value: "number", type: "int4" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
      [
        "b",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
      [
        "z",
        { kind: "literal", value: "true", base: { kind: "type", value: "boolean", type: "bool" } },
      ],
    ],
  });
});

test("select alias.* from values without column aliases, then another column", async () => {
  await testQuery({
    query: `SELECT v.*, true AS z FROM (VALUES (1, 'a')) v`,
    unknownColumns: ["column1", "column2"],
    expected: [
      [
        "column1",
        {
          kind: "union",
          value: [
            { kind: "type", value: "number", type: "int4" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
      [
        "column2",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
      [
        "z",
        { kind: "literal", value: "true", base: { kind: "type", value: "boolean", type: "bool" } },
      ],
    ],
  });
});

test("select alias.* from values joined with using, then another column", async () => {
  await testQuery({
    query: `SELECT v.*, member.id FROM (VALUES ($1, $2)) v (first_name, last_name) JOIN member USING (first_name, last_name)`,
    unknownColumns: ["first_name", "last_name"],
    expected: [
      ["first_name", { kind: "type", value: "string", type: "text" }],
      ["last_name", { kind: "type", value: "string", type: "text" }],
      ["id", { kind: "type", value: "number", type: "int4" }],
    ],
  });
});

test("select alias.* from values left joined with using", async () => {
  await testQuery({
    query: `SELECT v.*, member.id FROM (VALUES ($1)) v (first_name) LEFT JOIN member USING (first_name)`,
    unknownColumns: ["first_name"],
    expected: [
      [
        "first_name",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
      [
        "id",
        {
          kind: "union",
          value: [
            { kind: "type", value: "number", type: "int4" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select alias.column from values joined on equality", async () => {
  await testQuery({
    query: `SELECT v.id FROM (VALUES ($1)) v (id) JOIN member ON v.id = member.first_name`,
    unknownColumns: ["id"],
    expected: [["id", { kind: "type", value: "string", type: "text" }]],
  });
});

test("select alias.* from values beside a table with a same-named column", async () => {
  await testQuery({
    query: `SELECT v.*, true AS z FROM (VALUES ('hello')) v (id) CROSS JOIN member`,
    unknownColumns: ["id"],
    expected: [
      [
        "id",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
      [
        "z",
        { kind: "literal", value: "true", base: { kind: "type", value: "boolean", type: "bool" } },
      ],
    ],
  });
});

test("select alias.column from values beside a table with a same-named column", async () => {
  await testQuery({
    query: `SELECT v.id FROM member CROSS JOIN (VALUES ('hello')) v (id)`,
    unknownColumns: ["id"],
    expected: [
      [
        "id",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select alias.* from a subselect that selects alias.* from values, then another column", async () => {
  await testQuery({
    query: `SELECT s.*, 1 AS q FROM (SELECT v.*, true AS z FROM (VALUES (1, 'a')) v (a, b)) s`,
    unknownColumns: ["a", "b"],
    expected: [
      [
        "a",
        {
          kind: "union",
          value: [
            { kind: "type", value: "number", type: "int4" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
      [
        "b",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
      [
        "z",
        { kind: "literal", value: "true", base: { kind: "type", value: "boolean", type: "bool" } },
      ],
      ["q", { kind: "literal", value: "1", base: { kind: "type", value: "number", type: "int4" } }],
    ],
  });
});

test("select alias.* from values in a scalar subquery beside a table with a same-named column", async () => {
  await testQuery({
    query: `SELECT (SELECT v.* FROM (VALUES ('hello')) v (id)) AS value FROM member`,
    expected: [
      [
        "value",
        {
          kind: "union",
          value: [
            { kind: "type", value: "unknown", type: "unknown" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select a column using-joined after it was merged by a left join", async () => {
  await testQuery({
    query: `SELECT a.id AS a_id, b.id AS b_id FROM (VALUES (1)) a (id) LEFT JOIN (VALUES (2)) b (id) USING (id) JOIN (VALUES (1)) c (id) USING (id)`,
    unknownColumns: ["a_id", "b_id"],
    expected: [
      ["a_id", { kind: "type", value: "number", type: "int4" }],
      [
        "b_id",
        {
          kind: "union",
          value: [
            { kind: "type", value: "number", type: "int4" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select a column next to the same column of another source that is null-checked", async () => {
  await testQuery({
    query: `SELECT a.nullable_col, b.nullable_col AS other FROM test_nullability a CROSS JOIN test_nullability b WHERE a.nullable_col IS NOT NULL`,
    expected: [
      ["nullable_col", { kind: "type", value: "string", type: "text" }],
      [
        "other",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select alias.* from values with an unused cte beside a same-named column", async () => {
  await testQuery({
    query: `SELECT v.* FROM (WITH s AS (SELECT id FROM member) VALUES ('hello')) v (id)`,
    unknownColumns: ["id"],
    expected: [
      [
        "id",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select alias.* from values with a cte of the same name", async () => {
  await testQuery({
    query: `SELECT v.* FROM (WITH v AS (SELECT id FROM member) VALUES ('hello')) v (id)`,
    unknownColumns: ["id"],
    expected: [
      [
        "id",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select a column whose alias a subquery's join uses for another source", async () => {
  await testQuery({
    query: `
      SELECT a.nullable_col
      FROM test_nullability a
      CROSS JOIN (
        SELECT x.nullable_col AS joined
        FROM test_nullability a
        JOIN test_nullability x USING (nullable_col)
      ) s
    `,
    expected: [
      [
        "nullable_col",
        {
          kind: "union",
          value: [
            { kind: "type", value: "string", type: "text" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select alias.column from values beside a subquery whose join uses the same alias", async () => {
  await testQuery({
    query: `
      SELECT a.id
      FROM (VALUES (NULL::int)) a (id)
      CROSS JOIN (
        SELECT x.id AS joined
        FROM (VALUES (1)) a (id)
        JOIN (VALUES (1)) x (id) USING (id)
      ) s
    `,
    unknownColumns: ["id"],
    expected: [
      [
        "id",
        {
          kind: "union",
          value: [
            { kind: "type", value: "number", type: "int4" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select a subquery's column made non-null by its join", async () => {
  await testQuery({
    query: `
      SELECT s.joined
      FROM (
        SELECT x.nullable_col AS joined
        FROM test_nullability a
        JOIN test_nullability x USING (nullable_col)
      ) s
    `,
    expected: [["joined", { kind: "type", value: "string", type: "text" }]],
  });
});

test("select alias.column of a subquery whose star comes after a same-named column", async () => {
  await testQuery({
    query: `SELECT v.id FROM (SELECT v.* FROM member m CROSS JOIN (SELECT 'x'::text AS id) v) v`,
    unknownColumns: ["id"],
    expected: [["id", { kind: "type", value: "string", type: "text" }]],
  });
});

test("select a subquery's quoted output name that contains a dot", async () => {
  await testQuery({
    query: `
      SELECT "a.b"
      FROM (
        SELECT v.x AS "a.b"
        FROM (VALUES (NULL::int), (1)) v (x)
        WHERE v.x IS NOT NULL
      ) s
    `,
    unknownColumns: ["a.b"],
    expected: [["a.b", { kind: "type", value: "number", type: "int4" }]],
  });
});

test("select a column of a natural full join joined using that column", async () => {
  await testQuery({
    query: `
      SELECT b.id AS b_id
      FROM ((VALUES (1)) a (id) NATURAL FULL JOIN (VALUES (2)) b (id))
      JOIN (VALUES (1)) c (id) USING (id)
    `,
    unknownColumns: ["b_id"],
    expected: [
      [
        "b_id",
        {
          kind: "union",
          value: [
            { kind: "type", value: "number", type: "int4" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select alias.column from values beside a subquery that null-checks a same-named column", async () => {
  await testQuery({
    query: `
      SELECT a.id
      FROM (VALUES (NULL::int)) a (id)
      CROSS JOIN (SELECT 1 AS joined FROM (VALUES (1)) x (id) WHERE id IS NOT NULL) s
    `,
    unknownColumns: ["id"],
    expected: [
      [
        "id",
        {
          kind: "union",
          value: [
            { kind: "type", value: "number", type: "int4" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select a subquery's column that its own subquery takes from the outer query", async () => {
  await testQuery({
    query: `SELECT (SELECT s.id FROM (SELECT m.id) s) AS value FROM member m`,
    expected: [
      [
        "value",
        {
          kind: "union",
          value: [
            { kind: "type", value: "number", type: "int4" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select a left-joined subquery's column from an aliased cte", async () => {
  await testQuery({
    query: `
      SELECT s.id
      FROM (VALUES (1)) a (x)
      LEFT JOIN (
        WITH c AS (SELECT id FROM member)
        SELECT t.id FROM c AS t
      ) s ON false
    `,
    expected: [
      [
        "id",
        {
          kind: "union",
          value: [
            { kind: "type", value: "number", type: "int4" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select a union subquery's column", async () => {
  await testQuery({
    query: `SELECT s.x FROM (SELECT 1 AS x UNION ALL SELECT 2 AS x) s`,
    unknownColumns: ["x"],
    expected: [["x", { kind: "type", value: "number", type: "int4" }]],
  });
});

test("select a union subquery's column that one branch makes null", async () => {
  await testQuery({
    query: `SELECT s.x FROM (SELECT 1 AS x UNION ALL SELECT NULL::int AS x) s`,
    unknownColumns: ["x"],
    expected: [
      [
        "x",
        {
          kind: "union",
          value: [
            { kind: "type", value: "number", type: "int4" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select an intersect subquery's column that one branch only claims is non-null", async () => {
  await testQuery({
    query: `SELECT s.x FROM (SELECT NULL::int AS x INTERSECT SELECT length(NULL::text) AS y) s`,
    unknownColumns: ["x"],
    expected: [
      [
        "x",
        {
          kind: "union",
          value: [
            { kind: "type", value: "number", type: "int4" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select an intersect subquery's column that both branches make non-null", async () => {
  await testQuery({
    query: `SELECT s.x FROM (SELECT 1 AS x INTERSECT SELECT 2 AS x) s`,
    unknownColumns: ["x"],
    expected: [["x", { kind: "type", value: "number", type: "int4" }]],
  });
});

test("select a column whose name an aliased USING join hides", async () => {
  await testQuery({
    query: `
      SELECT b.id AS leaked
      FROM ((VALUES (1)) a (id) JOIN (VALUES (1)) b (id) USING (id)) j
      CROSS JOIN (VALUES (NULL::int)) b (id)
    `,
    unknownColumns: ["leaked"],
    expected: [
      [
        "leaked",
        {
          kind: "union",
          value: [
            { kind: "type", value: "number", type: "int4" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select a column joined USING an aliased join", async () => {
  await testQuery({
    query: `
      SELECT a.id
      FROM (VALUES (NULL::int)) a (id)
      JOIN ((VALUES (1)) b (id) JOIN (VALUES (1)) c (id) USING (id)) j USING (id)
    `,
    unknownColumns: ["id"],
    expected: [["id", { kind: "type", value: "number", type: "int4" }]],
  });
});

test("select an outer query's star in a subquery", async () => {
  await testQuery({
    query: `SELECT (SELECT s.id FROM (SELECT m.*) s) AS value FROM member m`,
    expected: [
      [
        "value",
        {
          kind: "union",
          value: [
            { kind: "type", value: "number", type: "int4" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select an outer column named like a subquery's null-checked qualified column", async () => {
  await testQuery({
    query: `
      SELECT b.x
      FROM (SELECT v.x FROM (VALUES (1)) v (x) WHERE v.x IS NOT NULL) s
      LEFT JOIN (VALUES (NULL::int)) b (x) ON true
    `,
    unknownColumns: ["x"],
    expected: [
      [
        "x",
        {
          kind: "union",
          value: [
            { kind: "type", value: "number", type: "int4" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});

test("select a column of an aliased USING join on a quoted name with a dot", async () => {
  await testQuery({
    query: `
      SELECT j.y AS leaked
      FROM ((VALUES (1, NULL::int)) a ("x.y", y) JOIN (VALUES (1)) b ("x.y") USING ("x.y")) j
    `,
    unknownColumns: ["leaked"],
    expected: [
      [
        "leaked",
        {
          kind: "union",
          value: [
            { kind: "type", value: "number", type: "int4" },
            { kind: "type", value: "null", type: "null" },
          ],
        },
      ],
    ],
  });
});
