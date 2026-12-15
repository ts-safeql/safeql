--# when json_build_object() takes a number cast to text
--# then the value is a string
SELECT json_build_object('code', 5::text) AS doc
--> { doc: { code: string } }
