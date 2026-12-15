--# setup

CREATE TABLE item (
  payload jsonb NOT NULL
);

CREATE TYPE money_pair AS (amount numeric, currency text);

INSERT INTO item VALUES ('{"tags": ["a", null], "prices": [{"amount": 1, "currency": "USD"}, {}]}');

--# when a JSON set-returning function is called in FROM
--# then jsonb_each_text() gives a text key and a nullable text value
SELECT kv.key, kv.value FROM item e, jsonb_each_text(e.payload) AS kv
--> { key: string; value: string | null }

--# then jsonb_array_elements_text() gives nullable text elements
SELECT elem FROM item e, jsonb_array_elements_text(e.payload -> 'tags') AS elem
--> { elem: string | null }

--# then jsonb_populate_recordset() gives nullable composite fields
SELECT p.amount, p.currency FROM item e, jsonb_populate_recordset(NULL::money_pair, e.payload -> 'prices') AS p
--> { amount: string | null; currency: string | null }

--# then jsonb_object_keys() gives non-null text keys
SELECT k FROM item e, jsonb_object_keys(e.payload) AS k
--> { k: string }

--# then json_each() gives a text key and a json value typed any
SELECT kv.key, kv.value FROM json_each('{"a": 1}'::json) AS kv
--> { key: string; value: any }
