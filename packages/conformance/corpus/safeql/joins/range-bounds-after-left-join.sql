--# setup
CREATE TABLE item (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE request (
  item_id integer NOT NULL REFERENCES item (id),
  during tstzrange NOT NULL,
  nights int4multirange
);

--# when range functions read a left joined column
--# then lower(), upper() and lower_inf() of the joined ranges are nullable
SELECT r.name, lower(b.during) AS starts, upper(b.nights) AS last_night, lower_inf(b.during) AS open_start
FROM item r
LEFT JOIN request b ON b.item_id = r.id
--> { name: string; starts: Date | null; last_night: number | null; open_start: boolean | null }
