CREATE EXTENSION vector;

CREATE TABLE note (
  id integer PRIMARY KEY,
  member_id integer NOT NULL REFERENCES member,
  embedding vector(3) NOT NULL
);
