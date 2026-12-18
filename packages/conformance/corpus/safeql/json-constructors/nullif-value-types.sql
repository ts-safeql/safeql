--# setup
CREATE TYPE mood AS ENUM ('happy', 'sad');
CREATE TABLE person (id int PRIMARY KEY, mood mood NOT NULL, name text NOT NULL);

--# when a JSON field is a NULLIF
--# then it has the type its first argument is compared as
SELECT jsonb_build_object('id', NULLIF('1', p.id), 'mood', NULLIF('sad', p.mood), 'name', NULLIF(p.name, '')) AS j FROM person p
--> { j: { id: number | null; mood: 'happy' | 'sad' | null; name: string | null } }
