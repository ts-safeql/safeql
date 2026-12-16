-- A column whose domain is NOT NULL reads as nullable.
--
-- Postgres checks a domain's NOT NULL only when a value is converted into the domain. A value that is
-- already of the domain type, such as an empty subquery over the same column, skips the check, so the
-- column can hold NULL. A cast into the domain is non-null.
--# options {"checkUnions":true}

--# setup
CREATE DOMAIN level_code AS varchar(8) NOT NULL CHECK (VALUE IN ('j', 's'));

CREATE TABLE member (
  id integer PRIMARY KEY,
  code level_code
);

--# when a column's domain is NOT NULL
--# then a column of a varchar domain that rejects NULL is a nullable union
SELECT code FROM member
--> { code: 'j' | 's' | null }
--~ code is never null: the level_code domain rejects NULL
