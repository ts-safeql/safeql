--# setup

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  title text NOT NULL
);

CREATE TABLE request (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
  coupon text
);

--# when ARRAY() wraps a subquery
--# then ARRAY() of a not-null column is a non-null number array
SELECT c.id, ARRAY(SELECT o.id FROM request o WHERE o.member_id = c.id ORDER BY o.id) AS requests
FROM member c
--> { id: number; requests: number[] }

--# then ARRAY() of a nullable column has nullable elements
SELECT c.id, ARRAY(SELECT o.coupon FROM request o WHERE o.member_id = c.id) AS coupons
FROM member c
--> { id: number; coupons: (string | null)[] }

--# then ARRAY() of ROW() values is unparsed record[] text, a string
SELECT ARRAY(SELECT row(p.id, p.title) FROM item p) AS pairs
--> { pairs: string }
