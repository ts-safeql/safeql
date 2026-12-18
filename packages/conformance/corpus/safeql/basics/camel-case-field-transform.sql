--# options {"fieldTransform":"camel"}

--# setup
CREATE TABLE member (
    id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL
);

--# when field names are transformed to camelCase
--# then snake_case columns come back in camelCase
SELECT id, first_name, last_name from member LIMIT 1
--> { id: number; firstName: string; lastName: string }

--# then ?column? passes through the transform unchanged
SELECT true
--> { '?column?': boolean }
