--# setup

CREATE DOMAIN price AS numeric(10, 2) CHECK (VALUE >= 0);

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text,
  phone text
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  title text NOT NULL,
  price price NOT NULL
);

CREATE TABLE note (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  item_id int NOT NULL REFERENCES item (id),
  member_id int REFERENCES member (id),
  stars smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
  body text
);

--# when JSON_ARRAY() is called
--# then the values come back as an array of the union of their types
SELECT JSON_ARRAY(p.id, p.title, p.price) AS j
FROM item p
--> { j: (number | string)[] }

--# then only NULL ON NULL makes the elements nullable
SELECT JSON_ARRAY(c.name, c.phone NULL ON NULL) AS with_nulls, JSON_ARRAY(c.name, c.phone) AS without_nulls
FROM member c
--> { with_nulls: (string | null)[]; without_nulls: string[] }

--# then JSON_ARRAY() of a subquery comes back as any
SELECT JSON_ARRAY(SELECT p.title FROM item p ORDER BY p.title) AS titles
--> { titles: any }

--# then an empty JSON_ARRAY() comes back as an array of any
SELECT JSON_ARRAY() AS j
--> { j: any[] }

--# then a row and a scalar come back as an array of both types
SELECT JSON_ARRAY(to_jsonb(r), r.stars) AS j
FROM note r
--> { j: ({ id: number; item_id: number; member_id: number | null; stars: number; body: string | null } | number)[] }
