--# setup
CREATE TABLE ticket (id int PRIMARY KEY, title text NOT NULL);
CREATE TABLE item (id int PRIMARY KEY, ticket_id int NOT NULL, price int NOT NULL);

INSERT INTO ticket VALUES (1, 'a'), (2, 'b');
INSERT INTO item VALUES (1, 1, 10);

--# when LEFT JOIN LATERAL ... ON true reads a subquery that always has one row
--# then the count is a string, and a sum over no rows can be null
SELECT t.id, x.n, x.total FROM ticket t LEFT JOIN LATERAL (SELECT count(*) AS n, sum(i.price) AS total FROM item i WHERE i.ticket_id = t.id) x ON true
--> { id: number; n: string; total: string | null }

--# then a computed column of a subquery without FROM is non-null
SELECT x.label FROM ticket t LEFT JOIN LATERAL (SELECT t.title || '!' AS label) x ON true
--> { label: string }

--# when the subquery or the condition can leave a row out
--# then GROUP BY makes the count nullable
SELECT x.n FROM ticket t LEFT JOIN LATERAL (SELECT count(*) AS n FROM item i WHERE i.ticket_id = t.id GROUP BY i.ticket_id) x ON true
--> { n: string | null }

--# then HAVING makes the count nullable
SELECT x.n FROM ticket t LEFT JOIN LATERAL (SELECT count(*) AS n FROM item i WHERE i.ticket_id = t.id HAVING count(*) > 0) x ON true
--> { n: string | null }

--# then a condition on the count makes it nullable
SELECT x.n FROM ticket t LEFT JOIN LATERAL (SELECT count(*) AS n FROM item i WHERE i.ticket_id = t.id) x ON x.n > 0
--> { n: string | null }

--# then a set-returning call beside the value makes it nullable
SELECT x.label FROM ticket t LEFT JOIN LATERAL (SELECT t.title AS label, generate_series(2, t.id) AS g) x ON true
--> { label: string | null }
