--# min_version 190000

--# setup

CREATE TABLE member (id int PRIMARY KEY, email text NOT NULL UNIQUE, nickname text);
INSERT INTO member VALUES (1, 'ada@safeql.dev', NULL), (2, 'grace@safeql.dev', 'Amazing');

CREATE TABLE booking (id int PRIMARY KEY, guest text, nights int4range, CONSTRAINT one_guest_a_night EXCLUDE USING gist (nights WITH &&));
INSERT INTO booking VALUES (1, NULL, '[1,3)');
ALTER TABLE booking ADD CONSTRAINT booking_guest_given NOT NULL guest NOT VALID;

--# when ON CONFLICT DO SELECT returns the row that was already there
--# then each column has the type it has in the table
INSERT INTO member (id, email) VALUES (1, 'ada@safeql.dev') ON CONFLICT (id) DO SELECT RETURNING id, email, nickname
--> { id: number; email: string; nickname: string | null }

--# then a column the insert gives a value is nullable if the old row has none
INSERT INTO member (id, email, nickname) VALUES (1, 'ada@safeql.dev', 'Countess') ON CONFLICT (id) DO SELECT RETURNING nickname
--> { nickname: string | null }

--# then a locked row has the same types
INSERT INTO member (id, email) VALUES (3, 'ada@safeql.dev') ON CONFLICT (email) DO SELECT FOR UPDATE RETURNING id, nickname
--> { id: number; nickname: string | null }

--# then a condition keeps the types
INSERT INTO member (id, email) VALUES (1, 'ada@safeql.dev') ON CONFLICT (id) DO SELECT WHERE member.id > 0 RETURNING id, nickname
--> { id: number; nickname: string | null }

--# then a constraint added NOT VALID leaves guest nullable
INSERT INTO booking (id, guest) VALUES (1, 'Ada') ON CONFLICT (id) DO SELECT RETURNING guest
--> { guest: string | null }

--# then an exclusion constraint cannot choose the row
INSERT INTO booking (id, guest, nights) VALUES (2, 'Ada', '[1,2)') ON CONFLICT ON CONSTRAINT one_guest_a_night DO SELECT RETURNING id
--> !! postgres-error: ON CONFLICT DO SELECT not supported with exclusion constraints
