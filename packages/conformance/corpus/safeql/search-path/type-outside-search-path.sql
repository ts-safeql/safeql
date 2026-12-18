--# setup
CREATE SCHEMA hidden;
CREATE TYPE hidden.mood AS ENUM ('calm', 'busy');
CREATE DOMAIN hidden.code AS text CHECK (VALUE <> '');
CREATE TYPE hidden.spot AS (x integer, y integer);

CREATE TABLE member (
  id integer PRIMARY KEY,
  mood hidden.mood NOT NULL,
  maybe_mood hidden.mood,
  code hidden.code NOT NULL,
  spot hidden.spot
);

--# when a column type lives in a schema outside search_path
--# then hidden enum columns give their labels, domain and composite a string
SELECT mood, maybe_mood, code, spot FROM member
--> { mood: 'calm' | 'busy'; maybe_mood: 'calm' | 'busy' | null; code: string; spot: string | null }

--# then parameters cast to hidden-schema types are accepted
SELECT id FROM member WHERE mood = $1::hidden.mood AND code = $2::hidden.code
--> { id: number }

--# then a hidden enum cast gives the label union, nullable for a parameter
SELECT $1::hidden.mood AS wanted, 'calm'::hidden.mood AS literal
--> { wanted: 'calm' | 'busy' | null; literal: 'calm' | 'busy' }

--# then jsonb_build_object() gives hidden enum labels and composite fields
SELECT jsonb_build_object('mood', mood, 'code', code, 'spot', spot) AS j FROM member
--> { j: { mood: 'calm' | 'busy'; code: string; spot: { x: number | null; y: number | null } | null } }
