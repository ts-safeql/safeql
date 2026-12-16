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
--# then key: value pairs are typed like the columns
SELECT JSON_OBJECT('id': p.id, 'title': p.title, 'discount': p.discount) AS j
FROM item p
--> { j: { id: number; title: string; discount: number | null } }

--# then pairs written with VALUE are typed like the columns
SELECT JSON_OBJECT('email' VALUE c.email, 'phone' VALUE c.phone) AS j
FROM member c
--> { j: { email: string; phone: string | null } }

--# then ABSENT ON NULL makes the phone key optional
SELECT JSON_OBJECT('email': c.email, 'phone': c.phone ABSENT ON NULL) AS j
FROM member c
--> { j: { email: string; phone?: string } }

--# then RETURNING jsonb gives a typed object with the enum labels
SELECT JSON_OBJECT('id': o.id, 'state': o.state RETURNING jsonb) AS j
FROM request o
--> { j: { id: number; state: 'cart' | 'paid' | 'shipped' | 'cancelled' } }

--# then a repeated key keeps the value that ABSENT ON NULL did not drop
SELECT JSON_OBJECT('contact': c.id, 'contact': c.phone ABSENT ON NULL) AS j
FROM member c
--> { j: { contact: number | string } }

--# then RETURNING text comes back as a non-null string
SELECT JSON_OBJECT('id': o.id RETURNING text) AS j
FROM request o
--> { j: string }

--# then an empty JSON_OBJECT() comes back as an empty object type
SELECT JSON_OBJECT() AS j
--> { j: { } }

--# then a nested JSON_OBJECT() comes back as a nested object
SELECT JSON_OBJECT('member': JSON_OBJECT('id': c.id, 'vip': c.vip), 'address': c.address) AS j
FROM member c
--> { j: { member: { id: number; vip: boolean }; address: any } }

--# then a leaf from the LEFT JOIN side is nullable
SELECT JSON_OBJECT('order': o.id, 'item': li.item_id) AS j
FROM request o
LEFT JOIN request_item li ON li.request_id = o.id
--> { j: { order: number; item: number | null } }

--# then jsonb_agg() of JSON_OBJECT() RETURNING jsonb has typed object elements
SELECT jsonb_agg(JSON_OBJECT('sku': p.code, 'stock': p.stock RETURNING jsonb)) AS j
FROM item p
--> { j: { sku: string | null; stock: number }[] | null }

--# then WITH UNIQUE KEYS is typed like an object without it
SELECT JSON_OBJECT('a': 1, 'b': c.vip WITH UNIQUE KEYS) AS j
FROM member c
--> { j: { a: number; b: boolean } }
