--# setup
CREATE TABLE request (id int PRIMARY KEY);

CREATE TABLE item_audit (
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

--# when object identifier, catalog and system columns are read
--# then regclass and the other reg columns come back as string
SELECT a.target, a.kind, a.handler, a.handler_signature, a.op, a.op_signature, a.space, a.actor, a.config, a.dictionary, a.collation_ref
FROM item_audit a
--> { target: string; kind: string | null; handler: string | null; handler_signature: string | null; op: string | null; op_signature: string | null; space: string | null; actor: string | null; config: string | null; dictionary: string | null; collation_ref: string | null }

--# then oid is a number; pg_lsn, char, timetz and interval are strings
SELECT a.object_id, a.position, a.marker, a.code, a.happened_at, a.duration
FROM item_audit a
--> { object_id: number; position: string | null; marker: string | null; code: string | null; happened_at: string | null; duration: string | null }

--# then array_agg() of regclass and oid gives nullable string[] and number[]
SELECT array_agg(a.target) AS targets, array_agg(a.object_id) AS ids
FROM item_audit a
--> { targets: string[] | null; ids: number[] | null }

--# then pg_class columns are non-null
SELECT c.oid, c.relname, c.relkind, c.reltuples, c.relnamespace::regnamespace AS schema
FROM pg_class c
WHERE c.relname = 'item_audit'
--> { oid: number; relname: string; relkind: string; reltuples: number; schema: string }

--# then pg_type columns joined to pg_attribute are non-null
SELECT t.oid::regtype AS type, t.typname, t.typlen, t.typarray
FROM pg_type t
JOIN pg_attribute att ON att.atttypid = t.oid
WHERE att.attrelid = 'request'::regclass AND att.attnum > 0
--> { type: string; typname: string; typlen: number; typarray: number }

--# then ctid, xmin and cmin are strings and tableoid is a number
SELECT b.ctid, b.xmin, b.cmin, b.tableoid
FROM request b
--> { ctid: string; xmin: string; cmin: string; tableoid: number }

--# then the snapshot and transaction id functions are nullable
SELECT pg_current_snapshot() AS snapshot, pg_current_xact_id() AS xid8, txid_current() AS legacy_xid
--> { snapshot: string | null; xid8: string | null; legacy_xid: string | null }
--~ snapshot is never null: a transaction always has a snapshot and an id
--~ xid8 is never null: a transaction always has a snapshot and an id
--~ legacy_xid is never null: a transaction always has a snapshot and an id
