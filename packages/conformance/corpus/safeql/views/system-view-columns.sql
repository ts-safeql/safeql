--# when a column of a system view comes from a NOT NULL catalog column
--# then pg_indexes.indexname is a non-null string
SELECT indexname
FROM pg_indexes
--> { indexname: string }

--# then information_schema.columns.column_name is a non-null string
SELECT column_name
FROM information_schema.columns
--> { column_name: string }
