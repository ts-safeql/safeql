--# setup

CREATE TABLE member (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  settings jsonb NOT NULL DEFAULT '{}',
  profile json
);

CREATE TABLE item (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  member_id int NOT NULL REFERENCES member (id),
  title text NOT NULL,
  meta jsonb
);

CREATE DOMAIN settings_doc AS jsonb CHECK (jsonb_typeof(VALUE) = 'object');
CREATE TABLE member_pref (
  member_id int PRIMARY KEY REFERENCES member (id),
  doc settings_doc NOT NULL,
  extra settings_doc
);

--# when a key is read out of a constant document
--# then ->> of a present key is a string
SELECT '{"a": {"b": 1}}'::jsonb ->> 'a'
--> { '?column?': string }
