--# setup
CREATE TABLE member (
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL
);

--# when an INSERT has no RETURNING clause
--# then the INSERT has no result columns
INSERT INTO member (first_name, last_name) VALUES ('Ada', 'Lovelace')
--> none
