--# options {"overrides":{"types":{"text":"CustomType","timestamptz":"Instant"},"columns":{"tag.col":"CustomType"}}}

--# setup
CREATE TABLE team (
    name TEXT NOT NULL
);

CREATE TABLE note (col TIMESTAMPTZ NOT NULL);

CREATE TABLE tag (col TIMESTAMPTZ NOT NULL);

--# when a type override covers the returned column type
--# then name from INSERT RETURNING has the text override CustomType
INSERT INTO team (name) VALUES ('overriden_type_inserted') RETURNING name
--> { name: CustomType }

--# then name from UPDATE RETURNING has the text override CustomType
UPDATE team SET name = 'overriden_type_updated' WHERE name = 'overriden_type_inserted' RETURNING name
--> { name: CustomType }

--# then name from DELETE RETURNING has the text override CustomType
DELETE FROM team WHERE name = 'overriden_type_updated' RETURNING name
--> { name: CustomType }

--# then note.col has the timestamptz override Instant beside a tag.col override
INSERT INTO note (col) VALUES (NOW()) RETURNING *
--> { col: Instant }
