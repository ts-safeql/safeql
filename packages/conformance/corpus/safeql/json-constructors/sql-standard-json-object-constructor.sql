--# setup

CREATE TYPE request_state AS ENUM ('cart', 'paid', 'shipped', 'cancelled');
CREATE DOMAIN sku AS text NOT NULL CHECK (VALUE ~ '^[A-Z]{3}-[0-9]+$');

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  email text NOT NULL UNIQUE,
  phone text,
  vip boolean NOT NULL DEFAULT false,
  address jsonb
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  code sku,
  title text NOT NULL,
  discount numeric(4, 2),
  stock int NOT NULL DEFAULT 0
);

CREATE TABLE request (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  state request_state NOT NULL DEFAULT 'cart'
);

CREATE TABLE request_item (
  request_id int NOT NULL REFERENCES request (id),
  item_id int NOT NULL REFERENCES item (id),
  PRIMARY KEY (request_id, item_id)
);

--# when JSON_OBJECT() is called
--# then ABSENT ON NULL makes the phone key optional
SELECT JSON_OBJECT('email': c.email, 'phone': c.phone ABSENT ON NULL) AS j
FROM member c
--> { j: { email: string; phone?: string } }

--# then a repeated key keeps the value that ABSENT ON NULL did not drop
SELECT JSON_OBJECT('contact': c.id, 'contact': c.phone ABSENT ON NULL) AS j
FROM member c
--> { j: { contact: number | string } }

--# then RETURNING text comes back as a non-null string
SELECT JSON_OBJECT('id': o.id RETURNING text) AS j
FROM request o
--> { j: string }
