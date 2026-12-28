--# setup
CREATE TABLE member (id INT PRIMARY KEY, nickname TEXT);
CREATE VIEW index_name AS SELECT indexname, tablespace FROM pg_indexes;

CREATE FUNCTION list_index_names() RETURNS TABLE (index_name NAME, space NAME)
  LANGUAGE sql STABLE AS $$ SELECT indexname, tablespace FROM pg_indexes $$

--# when a query reads a view that comes with PostgreSQL
--# then pg_indexes columns are as nullable as its definition says
SELECT indexname, tablespace FROM pg_indexes
--> { indexname: string; tablespace: string | null }

--# then information_schema columns are as nullable as their definition says
SELECT column_name, column_default FROM information_schema.columns
--> { column_name: string; column_default: string | null }

--# then a system view that reads another system view keeps its columns
SELECT relid, last_vacuum FROM pg_stat_user_tables
--> { relid: number; last_vacuum: Date | null }

--# then the optional side of a left join is null
SELECT m.id, i.indexname FROM member m LEFT JOIN pg_indexes i ON i.tablename = m.nickname
--> { id: number; indexname: string | null }

--# when a query reaches a system view through something else
--# then a view on it keeps its columns
SELECT indexname, tablespace FROM index_name
--> { indexname: string; tablespace: string | null }

--# then a function that reads it keeps its columns
SELECT index_name, space FROM list_index_names()
--> { index_name: string; space: string | null }
