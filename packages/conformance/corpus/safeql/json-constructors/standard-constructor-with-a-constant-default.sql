--# setup
CREATE TABLE item (id int PRIMARY KEY, sold boolean NOT NULL);

--# when a standard JSON constructor has an untyped constant as its default
--# then the constant is read as JSON and the fields keep their types
SELECT CASE WHEN i.sold THEN JSON_OBJECT('id': i.id) ELSE '{}' END AS sale, COALESCE((SELECT JSON_ARRAYAGG(j.id) FROM item j), '[]') AS ids FROM item i
--> { sale: { id?: number }; ids: number[] }
