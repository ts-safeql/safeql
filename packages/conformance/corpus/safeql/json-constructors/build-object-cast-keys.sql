--# when a constant key is cast
--# then a cast that keeps the text keeps the key
SELECT jsonb_build_object('id'::text, 1, 7::int, 2) AS kept
--> { kept: { id: number; '7': number } }

--# then a cast that may rewrite the text makes the object any
SELECT jsonb_build_object('001'::int, true) AS number_key, jsonb_build_object('abcdef'::varchar(3), true) AS cut_key
--> { number_key: any; cut_key: any }
