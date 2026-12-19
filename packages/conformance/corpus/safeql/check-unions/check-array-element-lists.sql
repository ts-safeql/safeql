--# options {"checkUnions":true}

--# setup
CREATE DOMAIN label_list AS text[] CHECK (VALUE <@ ARRAY['bug', 'idea']);

CREATE TABLE board (
  id integer PRIMARY KEY,
  labels text[] NOT NULL CHECK (labels <@ ARRAY['bug', 'idea']),
  flags text[] CHECK (flags <@ ARRAY['hot', 'cold']::text[]),
  kinds label_list,
  notes text[] NOT NULL CHECK (cardinality(notes) < 3)
);

INSERT INTO board VALUES (1, '{bug}', NULL, NULL, '{}');

--# when a CHECK keeps every element of a text array within a list
--# then the elements are a union of the listed values
SELECT labels FROM board
--> { labels: ('bug' | 'idea')[] }

--# then a nullable array with a cast list is a nullable array of the union
SELECT flags FROM board
--> { flags: ('hot' | 'cold')[] | null }

--# then a domain with the CHECK gives the union too
SELECT kinds FROM board
--> { kinds: ('bug' | 'idea')[] | null }

--# then INSERT RETURNING keeps the union
INSERT INTO board (id, labels, notes) VALUES (2, '{idea}', '{}') RETURNING labels
--> { labels: ('bug' | 'idea')[] }

--# when a CHECK on a text array is not a list
--# then the elements stay strings
SELECT notes FROM board
--> { notes: string[] }
