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
--# then an INSERT into the nullable motto returns motto as nullable
INSERT INTO team (id, name, motto, code, slogan) VALUES ($1, $2, $3, $4, $5) RETURNING motto
--> { motto: string | null }

--# then an INSERT into a NOT NULL domain column returns code as non-null
INSERT INTO team (id, name, code, slogan) VALUES ($1, $2, $3, $4) RETURNING code
--> { code: string }

--# then an INSERT into a CHECK IS NOT NULL column returns slogan as non-null
INSERT INTO team (id, name, code, slogan) VALUES ($1, $2, $3, $4) RETURNING slogan
--> { slogan: string }

--# then an UPDATE of the nullable motto returns motto as nullable
UPDATE team SET motto = $1 WHERE id = $2 RETURNING id, motto
--> { id: number; motto: string | null }

--# then an UPDATE of the domain and CHECK columns returns both as non-null
UPDATE team SET code = $1, slogan = $2 WHERE id = $3 RETURNING code, slogan
--> { code: string; slogan: string }

--# when parameters fill several rows or an upsert
--# then a multi-row INSERT returns the domain and CHECK columns as non-null
INSERT INTO team (id, name, code, slogan) VALUES ($1, $2, $3, $4), ($1 + 1, $5, $6, $7) RETURNING code, slogan
--> { code: string; slogan: string }

--# then ON CONFLICT DO UPDATE of the CHECK column returns slogan as non-null
INSERT INTO team (id, name, code, slogan) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO UPDATE SET slogan = $5 RETURNING slogan
--> { slogan: string }

--# when parameters fill columns through a row-value assignment
--# then the domain and CHECK columns come back non-null
UPDATE team SET (code, slogan) = ($1, $2) WHERE id = $3 RETURNING code, slogan
--> { code: string; slogan: string }

--# then each column keeps its own NULL rule, so only motto may be NULL
UPDATE team SET (motto, code) = ($1, $2) WHERE id = $3 RETURNING motto, code
--> { motto: string | null; code: string }

--# then a sub-select filling the domain column returns it as nullable
UPDATE team SET (code, motto) = (SELECT t.code, t.motto FROM team t WHERE t.name = 'archive') WHERE id = $1 RETURNING code
--> { code: string | null }
