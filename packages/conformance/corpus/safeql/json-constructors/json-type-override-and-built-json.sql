--# options {"overrides":{"types":{"jsonb":"Json"}}}

--# setup
CREATE TABLE member (id int NOT NULL, settings jsonb NOT NULL);

INSERT INTO member VALUES (1, '{"theme": "dark"}');

--# when the overrides option maps jsonb
--# then a column takes the override and built JSON keeps its own shape
SELECT settings, jsonb_build_object('id', id) AS built FROM member
--> { settings: Json; built: { id: number } }
