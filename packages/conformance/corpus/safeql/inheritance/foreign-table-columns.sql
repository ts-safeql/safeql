--# setup

CREATE FOREIGN DATA WRAPPER archive_wrapper;
CREATE SERVER archive_server FOREIGN DATA WRAPPER archive_wrapper;
CREATE FOREIGN TABLE archived_item (
  id integer NOT NULL,
  plate text NOT NULL
) SERVER archive_server;

--# when a foreign table declares NOT NULL columns
--# then the foreign table columns are nullable
SELECT id, plate FROM archived_item
--> { id: number | null; plate: string | null }
--~ runtime error: foreign-data wrapper "archive_wrapper" has no handler (55000)
