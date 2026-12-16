--# setup
CREATE EXTENSION hstore;
CREATE EXTENSION cube;
CREATE EXTENSION earthdistance;
CREATE EXTENSION seg;
CREATE EXTENSION isn;
CREATE EXTENSION lo;

CREATE TABLE member (
  id integer PRIMARY KEY,
  attrs hstore NOT NULL,
  extra hstore,
  position cube NOT NULL,
  home earth NOT NULL,
  reach seg NOT NULL,
  book isbn13 NOT NULL,
  avatar lo NOT NULL
);

--# when extension types are put inside JSON
--# then an hstore value comes back as a map of nullable strings
SELECT to_jsonb(attrs) AS attrs, jsonb_build_object('attrs', attrs, 'extra', extra) AS both_maps FROM member
--> { attrs: Record<string, string | null>; both_maps: { attrs: Record<string, string | null>; extra: Record<string, string | null> | null } }

--# then cube, earth, seg, isbn13 and lo values come back as strings
SELECT jsonb_build_object('position', position, 'home', home, 'reach', reach, 'book', book, 'avatar', avatar) AS j FROM member
--> { j: { position: string; home: string; reach: string; book: string; avatar: string } }

--# then a row has hstore columns as maps, id as a number and the rest as strings
SELECT to_jsonb(m) AS j FROM member m
--> { j: { id: number; attrs: Record<string, string | null>; extra: Record<string, string | null> | null; position: string; home: string; reach: string; book: string; avatar: string } }
