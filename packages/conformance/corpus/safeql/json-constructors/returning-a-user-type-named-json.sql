--# setup

CREATE SCHEMA app;
CREATE DOMAIN app.json AS text;

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY
);

--# when a SQL-standard JSON constructor returns app.json, a domain over text
--# then the value inside a built object is not typed as an object or array
SELECT jsonb_build_object(
  'custom', JSON_OBJECT('id': m.id RETURNING app.json),
  'list', JSON_ARRAY(m.id RETURNING app.json),
  'builtin', JSON_OBJECT('id': m.id RETURNING pg_catalog.json)
) AS j
FROM member m
--> { j: { custom: any; list: any; builtin: { id: number } } }
