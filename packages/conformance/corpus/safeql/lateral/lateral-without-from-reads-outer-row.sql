--# setup
CREATE TABLE item (
  name text NOT NULL,
  floor integer,
  capacity integer NOT NULL
);

CREATE TABLE member (
  id integer PRIMARY KEY,
  name text NOT NULL,
  phone text
);

CREATE TABLE request (
  id integer PRIMARY KEY,
  member_id integer,
  during tstzrange NOT NULL
);

--# when a LATERAL subquery without FROM reads the outer row
--# then upper() of a name from a LEFT JOIN is nullable
SELECT b.id, g.name, info.shout
FROM request b
LEFT JOIN member g ON g.id = b.member_id
CROSS JOIN LATERAL (SELECT upper(g.name) AS shout) info
--> { id: number; name: string | null; shout: string | null }

--# then lower() and upper() of an outer range are nullable
SELECT b.id, w.starts, w.ends
FROM request b
CROSS JOIN LATERAL (SELECT lower(b.during) AS starts, upper(b.during) AS ends) w
--> { id: number; starts: Date | null; ends: Date | null }

--# then VALUES of outer columns give literal labels and a nullable weight
SELECT r.name, v.label, v.weight
FROM item r
CROSS JOIN LATERAL (VALUES ('floor', r.floor), ('capacity', r.capacity)) AS v (label, weight)
--> { name: string; label: 'floor' | 'capacity'; weight: number | null }

--# then a UNION ALL of outer columns gives a nullable value
SELECT g.name, contact.value
FROM member g
CROSS JOIN LATERAL (
  SELECT g.phone AS value
  UNION ALL
  SELECT g.name
) contact
--> { name: string; value: string | null }
