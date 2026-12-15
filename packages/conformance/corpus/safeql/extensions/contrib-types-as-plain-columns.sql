--# setup
CREATE EXTENSION hstore;
CREATE EXTENSION cube;
CREATE EXTENSION earthdistance;
CREATE EXTENSION seg;
CREATE EXTENSION isn;
CREATE EXTENSION lo;

CREATE TABLE member (
  attrs hstore NOT NULL,
  position cube NOT NULL,
  home earth NOT NULL,
  reach seg NOT NULL,
  book isbn13 NOT NULL,
  avatar lo NOT NULL
);

--# when columns have contrib extension types
--# then hstore, cube, earth, seg and isbn13 are strings, lo is a number
SELECT attrs, position, home, reach, book, avatar FROM member
--> { attrs: string; position: string; home: string; reach: string; book: string; avatar: number }
