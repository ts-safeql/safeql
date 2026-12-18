--# setup
CREATE TYPE constructor AS ENUM ('a', 'b');
CREATE DOMAIN "toString" AS text;

CREATE TABLE member (
  kind constructor NOT NULL,
  note "toString" NOT NULL
);

INSERT INTO member VALUES ('a', 'x');

--# when a type is named like a built-in JavaScript object key
--# then the column gets the type's own TypeScript type
SELECT kind, note FROM member
--> { kind: 'a' | 'b'; note: string }
