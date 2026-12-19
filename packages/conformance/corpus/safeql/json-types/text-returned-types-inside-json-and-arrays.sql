--# setup
CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name name NOT NULL,
  rate money NOT NULL,
  flags bit(4) NOT NULL,
  network inet,
  floor_plan xml,
  search tsvector NOT NULL,
  key uuid NOT NULL DEFAULT gen_random_uuid()
);

CREATE TABLE request (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  item_id int NOT NULL REFERENCES item (id),
  stay tstzrange NOT NULL,
  slots int4multirange NOT NULL DEFAULT '{}'
);

CREATE TABLE item_audit (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  target regclass NOT NULL,
  kind regtype,
  handler regproc,
  handler_signature regprocedure,
  op regoper,
  op_signature regoperator,
  space regnamespace,
  actor regrole,
  config regconfig,
  dictionary regdictionary,
  collation_ref regcollation,
  object_id oid NOT NULL,
  position pg_lsn,
  marker "char",
  code char(2),
  happened_at timetz,
  duration interval,
  related oid[],
  details jsonb NOT NULL
);

INSERT INTO item_audit (target, object_id, details) VALUES ('item', 1, 'null');

--# when columns returned as text are wrapped in an array
--# then inet, bit, name and range elements come back as strings
SELECT
  ARRAY[r.network] AS networks,
  ARRAY[r.flags] AS flags,
  ARRAY[r.name] AS names,
  array_agg(b.stay) OVER (PARTITION BY r.id) AS stays
FROM item r
JOIN request b ON b.item_id = r.id
--> { networks: (string | null)[]; flags: string[]; names: string[]; stays: string[] }

--# when columns returned as text are put inside JSON
--# then range, multirange, inet, bit, money, tsvector, xml and uuid are strings
SELECT jsonb_build_object(
  'stay', b.stay,
  'slots', b.slots,
  'network', r.network,
  'flags', r.flags,
  'rate', r.rate,
  'search', r.search,
  'plan', r.floor_plan,
  'key', r.key
) AS j
FROM request b
JOIN item r ON r.id = b.item_id
--> { j: { stay: string; slots: string; network: string | null; flags: string; rate: string; search: string; plan: string | null; key: string } }

--# then oid, reg*, pg_lsn, char, time and interval columns of a row are strings
SELECT to_jsonb(a) AS row, jsonb_build_object('target', a.target, 'id', a.object_id, 'lsn', a.position) AS j
FROM item_audit a
--> { row: { id: number; target: string; kind: string | null; handler: string | null; handler_signature: string | null; op: string | null; op_signature: string | null; space: string | null; actor: string | null; config: string | null; dictionary: string | null; collation_ref: string | null; object_id: string; position: string | null; marker: string | null; code: string | null; happened_at: string | null; duration: string | null; related: string[] | null; details: any }; j: { target: string; id: string; lsn: string | null } }

--# then a bytea value comes back as a string
SELECT jsonb_build_object('digest', sha256(convert_to(r.name::text, 'UTF8'))) AS j
FROM item r
--> { j: { digest: string } }

--# when an oid is put inside JSON
--# then to_jsonb() of an oid is a string
SELECT to_jsonb(a.object_id) AS id FROM item_audit a
--> { id: string }

--# then oid arrays and aggregated oids are arrays of strings
SELECT jsonb_build_object('related', a.related) AS j, json_agg(a.object_id) OVER () AS ids FROM item_audit a
--> { j: { related: string[] | null }; ids: string[] }

--# when a jsonb column under NOT NULL holds a JSON null
--# then the column inside built JSON is any JSON value
SELECT jsonb_build_object('details', a.details) AS j FROM item_audit a
--> { j: { details: any } }

--# then its text through #>> is nullable
SELECT a.details #>> '{}' AS raw FROM item_audit a
--> { raw: string | null }

--# then jsonb_typeof() of it is a non-null string
SELECT jsonb_typeof(a.details) AS kind FROM item_audit a
--> { kind: string }
