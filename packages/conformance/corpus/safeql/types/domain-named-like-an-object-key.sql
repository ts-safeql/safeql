--# setup
CREATE DOMAIN constructor AS text[];
CREATE TABLE build (parts constructor NOT NULL);

--# when a domain is named like a key that every JavaScript object has
--# then the column has the type under the domain
SELECT parts FROM build
--> { parts: string[] }
