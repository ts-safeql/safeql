--# setup
CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text,
  phone text
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  title text NOT NULL
);

--# when a JSON array aggregate gets NULL inputs
--# then the _strict aggregates drop nulls from the element type
SELECT jsonb_agg_strict(c.phone) AS phones, json_agg_strict(c.name) AS names
FROM member c
--> { phones: string[] | null; names: string[] | null }

--# then JSON_ARRAYAGG() comes back as a nullable array
SELECT JSON_ARRAYAGG(p.title ORDER BY p.title) AS titles
FROM item p
--> { titles: string[] | null }

--# then only NULL ON NULL makes JSON_ARRAYAGG() elements nullable
SELECT JSON_ARRAYAGG(c.name NULL ON NULL) AS with_nulls, JSON_ARRAYAGG(c.name) AS without_nulls
FROM member c
--> { with_nulls: (string | null)[] | null; without_nulls: string[] | null }
