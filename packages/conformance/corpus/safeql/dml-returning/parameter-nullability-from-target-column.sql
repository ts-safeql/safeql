--# setup
CREATE DOMAIN required_text AS text NOT NULL;

CREATE TABLE team (
  id integer PRIMARY KEY,
  name text NOT NULL,
  motto text,
  code required_text,
  slogan text CHECK (slogan IS NOT NULL)
);

--# when a parameter fills a column on INSERT or UPDATE
--# then an INSERT into a NOT NULL domain column returns code as non-null
INSERT INTO team (id, name, code, slogan) VALUES ($1, $2, $3, $4) RETURNING code
--> { code: string }

--# then an INSERT into a CHECK IS NOT NULL column returns slogan as non-null
INSERT INTO team (id, name, code, slogan) VALUES ($1, $2, $3, $4) RETURNING slogan
--> { slogan: string }

--# then an UPDATE of the domain and CHECK columns returns both as non-null
UPDATE team SET code = $1, slogan = $2 WHERE id = $3 RETURNING code, slogan
--> { code: string; slogan: string }
