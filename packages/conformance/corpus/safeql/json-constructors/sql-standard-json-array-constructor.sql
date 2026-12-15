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
--# then only NULL ON NULL makes the elements nullable
SELECT JSON_ARRAY(c.name, c.phone NULL ON NULL) AS with_nulls, JSON_ARRAY(c.name, c.phone) AS without_nulls
FROM member c
--> { with_nulls: (string | null)[]; without_nulls: string[] }
