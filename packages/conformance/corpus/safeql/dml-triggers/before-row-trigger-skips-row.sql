--# setup

CREATE TABLE member (
  id integer PRIMARY KEY,
  first_name text NOT NULL,
  nickname text
);

CREATE FUNCTION skip_quiet_members() RETURNS trigger
  LANGUAGE plpgsql AS $$ BEGIN IF NEW.nickname IS NULL THEN RETURN NULL; END IF; RETURN NEW; END $$;

CREATE TRIGGER member_skip_quiet BEFORE INSERT OR UPDATE ON member
  FOR EACH ROW EXECUTE FUNCTION skip_quiet_members();

--# when a BEFORE ROW trigger can skip the row
--# then INSERT RETURNING columns keep their declared nullability
INSERT INTO member (id, first_name, nickname) VALUES (1, 'a', NULL) RETURNING id, first_name, nickname
--> { id: number; first_name: string; nickname: string | null }
--~ nickname is never null: the trigger skips a row whose nickname is NULL

--# then UPDATE RETURNING columns keep their declared nullability
UPDATE member SET first_name = 'b' WHERE id = 1 RETURNING id, first_name, nickname
--> { id: number; first_name: string; nickname: string | null }
--~ nickname is never null: the trigger skips a row whose nickname is NULL
