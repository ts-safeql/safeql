--# setup

CREATE TABLE note (
  id integer PRIMARY KEY,
  body text,
  search tsvector NOT NULL
);

INSERT INTO note VALUES (1, NULL, 'cat sat');
INSERT INTO note VALUES (2, 'cat', 'cat:1A');

--# when a tsvector is unnested in FROM
--# then the lexeme is non-null, and its positions and weights are nullable
SELECT n.id, u.lexeme, u.positions, u.weights FROM note n, unnest(n.search) AS u
--> { id: number; lexeme: string; positions: number[] | null; weights: string[] | null }

--# then a star keeps the nullability of the columns after it
SELECT u.*, n.* FROM note n, unnest(n.search) AS u
--> { lexeme: string; positions: number[] | null; weights: string[] | null; id: number; body: string | null; search: string }

--# then the WITH ORDINALITY position comes back as a bigint string
SELECT * FROM unnest('cat sat'::tsvector) WITH ORDINALITY AS u
--> { lexeme: string; positions: number[] | null; weights: string[] | null; ordinality: string }
