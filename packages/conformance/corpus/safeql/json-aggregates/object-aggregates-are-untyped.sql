--# setup
CREATE DOMAIN sku AS text NOT NULL CHECK (VALUE ~ '^[A-Z]{3}-[0-9]+$');

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  email text NOT NULL,
  name text,
  phone text,
  vip boolean NOT NULL DEFAULT false
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  code sku,
  stock int NOT NULL DEFAULT 0
);

CREATE TABLE note (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  item_id int NOT NULL REFERENCES item (id),
  stars smallint NOT NULL CHECK (stars BETWEEN 1 AND 5)
);

--# when an object aggregate is called
--# then jsonb_object_agg() comes back as any
SELECT jsonb_object_agg(p.code, p.stock) AS stock_by_code
FROM item p
--> { stock_by_code: any }

--# then json_object_agg() of phone values comes back as any
SELECT json_object_agg(c.email, c.phone) AS phone_by_email
FROM member c
--> { phone_by_email: any }

--# then the _strict and _unique variants come back as any
SELECT
  jsonb_object_agg_strict(c.email, c.name) AS names,
  jsonb_object_agg_unique(c.email, c.vip) AS vip
FROM member c
--> { names: any; vip: any }

--# then JSON_OBJECTAGG() comes back as any
SELECT JSON_OBJECTAGG(p.code VALUE p.stock) AS stock
FROM item p
--> { stock: any }

--# then JSON_OBJECTAGG() RETURNING jsonb comes back as any
SELECT JSON_OBJECTAGG(c.email VALUE c.name ABSENT ON NULL RETURNING jsonb) AS names
FROM member c
--> { names: any }

--# then jsonb_object_agg() from LEFT JOIN LATERAL with COALESCE is any
SELECT p.id, coalesce(counts.by_star, '{}') AS by_star
FROM item p
LEFT JOIN LATERAL (
  SELECT jsonb_object_agg(r.stars, r.id) AS by_star
  FROM note r
  WHERE r.item_id = p.id
) counts ON true
--> { id: number; by_star: any }
