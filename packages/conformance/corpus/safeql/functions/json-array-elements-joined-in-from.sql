--# setup
CREATE TABLE all_types (
  id SERIAL PRIMARY KEY NOT NULL,
  json_column JSON NOT NULL
);

INSERT INTO all_types (json_column) VALUES ('[1]');

--# when json_array_elements() is joined in FROM
--# then ->> on each element gives a nullable text column
SELECT value ->> 'code' AS code
FROM all_types
CROSS JOIN json_array_elements(json_column) AS value
--> { code: string | null }

--# then the element value of an INNER JOIN ON true comes back as any
SELECT t.id, v.value
FROM all_types t
INNER JOIN json_array_elements(t.json_column) AS v ON true
--> { id: number; value: any }
