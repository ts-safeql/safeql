CREATE EXTENSION citext;

CREATE TABLE member (
  id integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  email citext NOT NULL,
  bio text
);
