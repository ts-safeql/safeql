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
  duration interval
);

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
--> { row: { id: number; target: string; kind: string | null; handler: string | null; handler_signature: string | null; op: string | null; op_signature: string | null; space: string | null; actor: string | null; config: string | null; dictionary: string | null; collation_ref: string | null; object_id: string; position: string | null; marker: string | null; code: string | null; happened_at: string | null; duration: string | null }; j: { target: string; id: string; lsn: string | null } }

--# then a bytea value comes back as a string
SELECT jsonb_build_object('digest', sha256(convert_to(r.name::text, 'UTF8'))) AS j
FROM item r
--> { j: { digest: string } }
