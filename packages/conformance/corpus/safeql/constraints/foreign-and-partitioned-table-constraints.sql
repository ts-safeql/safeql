--# setup
CREATE EXTENSION file_fdw;
CREATE SERVER remote_server FOREIGN DATA WRAPPER file_fdw;

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  level text NOT NULL CHECK (level IN ('junior', 'senior'))
);

CREATE FOREIGN TABLE member_remote (
  id integer NOT NULL,
  first_name text NOT NULL CHECK (first_name <> ''),
  level text NOT NULL CHECK (level IN ('junior', 'senior'))
) SERVER remote_server OPTIONS (filename '/dev/null');

CREATE TABLE item_log (
  member_id integer NOT NULL,
  region text NOT NULL,
  note text NOT NULL
) PARTITION BY LIST (region);

CREATE TABLE item_log_local PARTITION OF item_log DEFAULT;

CREATE FOREIGN TABLE item_log_archive PARTITION OF item_log FOR VALUES IN ('archived region kept remotely')
  SERVER remote_server OPTIONS (filename '/dev/null');

--# when NOT NULL columns sit on local, foreign and partitioned tables
--# then the NOT NULL columns of a local table are non-null
SELECT id, first_name, level FROM member
--> { id: number; first_name: string; level: string }

--# then the columns of a foreign table are nullable despite their constraints
SELECT id, first_name, level FROM member_remote
--> { id: number | null; first_name: string | null; level: string | null }
--~ id is never null: file_fdw reads no rows from /dev/null
--~ first_name is never null: file_fdw reads no rows from /dev/null
--~ level is never null: file_fdw reads no rows from /dev/null

--# then a parent with a foreign partition has nullable columns
SELECT member_id, region, note FROM item_log
--> { member_id: number | null; region: string | null; note: string | null }
--~ member_id is never null: file_fdw reads no rows from /dev/null, and the local partition rejects NULL
--~ region is never null: file_fdw reads no rows from /dev/null, and the local partition rejects NULL
--~ note is never null: file_fdw reads no rows from /dev/null, and the local partition rejects NULL

--# then the local partition of a mixed parent has non-null columns
SELECT member_id, region, note FROM item_log_local
--> { member_id: number; region: string; note: string }

--# then the foreign partition has nullable columns
SELECT member_id, region, note FROM item_log_archive
--> { member_id: number | null; region: string | null; note: string | null }
--~ member_id is never null: file_fdw reads no rows from /dev/null
--~ region is never null: file_fdw reads no rows from /dev/null
--~ note is never null: file_fdw reads no rows from /dev/null

--# then a note an UPDATE sets through the mixed parent is nullable
UPDATE item_log SET note = 'checked' RETURNING note
--> { note: string | null }
--~ runtime error: cannot update foreign table "item_log_archive" (0A000)
