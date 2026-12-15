--# setup

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  email text NOT NULL UNIQUE,
  name text,
  address jsonb
);

--# when a value is tested with IS JSON
--# then IS JSON predicates are nullable booleans
SELECT
  c.address IS JSON OBJECT AS is_object,
  c.address IS NOT JSON ARRAY AS not_array,
  c.name IS JSON SCALAR AS name_is_scalar,
  c.email IS JSON WITH UNIQUE KEYS AS unique_keys
FROM member c
--> { is_object: boolean | null; not_array: boolean | null; name_is_scalar: boolean | null; unique_keys: boolean | null }
--~ unique_keys is never null: email is not null
