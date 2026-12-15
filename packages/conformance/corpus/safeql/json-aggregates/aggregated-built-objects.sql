--# setup
CREATE TYPE item_status AS ENUM ('draft', 'published', 'archived');
CREATE DOMAIN positive_int AS int CHECK (VALUE > 0);

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
  editor_id int REFERENCES member (id),
  title text NOT NULL,
  body text,
  status item_status NOT NULL DEFAULT 'draft',
  tags text[],
  scores int[] NOT NULL DEFAULT '{}',
  views bigint NOT NULL DEFAULT 0,
  rating numeric(3, 1),
  word_count positive_int,
  published_at timestamptz,
  created_on date NOT NULL DEFAULT current_date,
  meta jsonb
);

CREATE VIEW published_item AS
  SELECT p.id, p.member_id, p.title, p.published_at, p.rating
  FROM item p
  WHERE p.status = 'published';

--# when jsonb_agg() runs over a window frame
--# then a frame without CURRENT ROW comes back as a nullable array
SELECT p.id, jsonb_agg(p.id) OVER (ORDER BY p.id ROWS BETWEEN 1 FOLLOWING AND 2 FOLLOWING) AS next_ids
FROM item p
--> { id: number; next_ids: number[] | null }
