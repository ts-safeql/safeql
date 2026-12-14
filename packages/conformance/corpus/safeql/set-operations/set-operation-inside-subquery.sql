--# setup
CREATE TABLE member (
  id integer PRIMARY KEY,
  email text NOT NULL
);

CREATE TABLE item (
  id integer PRIMARY KEY,
  sku text NOT NULL
);

CREATE TABLE request (
  id integer PRIMARY KEY,
  member_id integer NOT NULL REFERENCES member (id)
);

CREATE TABLE request_item (
  item_id integer NOT NULL REFERENCES item (id),
  quantity integer NOT NULL
);

CREATE TABLE request_change (
  request_id integer NOT NULL REFERENCES request (id)
);

--# when a set operation sits inside a larger query
--# then arms with their own ORDER BY and LIMIT give a non-null string code
(SELECT sku AS code FROM item ORDER BY sku LIMIT 3)
UNION ALL
(SELECT email FROM member ORDER BY email LIMIT 3)
ORDER BY code
--> { code: string }
