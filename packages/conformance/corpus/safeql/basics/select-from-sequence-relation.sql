--# setup
CREATE SEQUENCE ticket_seq;
CREATE VIEW ticket_seq_view AS SELECT last_value, is_called FROM ticket_seq;
CREATE SCHEMA archive;
CREATE TABLE archive.ticket_seq (last_value text, note text NOT NULL);

--# when a query reads a sequence or a relation of the same name
--# then last_value and log_cnt come back as string, is_called as boolean
SELECT last_value, log_cnt, is_called FROM ticket_seq
--> { last_value: string; log_cnt: string; is_called: boolean }

--# then a view over a sequence has the sequence's column types
SELECT last_value, is_called FROM ticket_seq_view
--> { last_value: string; is_called: boolean }

--# then a same-named table in another schema has its own column types
SELECT last_value, note FROM archive.ticket_seq
--> { last_value: string | null; note: string }

--# then a WITH query named like the sequence shadows it
WITH ticket_seq AS (SELECT 'x'::text AS last_value) SELECT last_value FROM ticket_seq
--> { last_value: 'x' }
