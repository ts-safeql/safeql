--# setup
CREATE DOMAIN quantity AS integer;

CREATE TABLE item (
  data jsonb NOT NULL
);

INSERT INTO item VALUES ('1');
INSERT INTO item SELECT 'null' WHERE current_setting('server_version_num')::integer >= 180000;

--# when a jsonb value is cast to a domain over a number or to a sized numeric
--# then the result is nullable on PostgreSQL 18, which turns JSON null into NULL
SELECT data::quantity AS count, data::numeric(5, 2) AS price FROM item
--> { count: number; price: string }
--> [pg18] { count: number | null; price: string | null }
