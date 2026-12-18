--# setup
CREATE TYPE floor_span AS RANGE (subtype = smallint);

CREATE TABLE item (
  floors floor_span
);

CREATE TABLE request (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  item_id int NOT NULL,
  stay tstzrange NOT NULL,
  nights daterange,
  slots int4multirange NOT NULL,
  blackout datemultirange,
  price_band numrange,
  local_window tsrange,
  seats int8range
);

--# when range and multirange columns are selected
--# then built-in range columns come back as string
SELECT b.stay, b.nights, b.price_band, b.local_window, b.seats
FROM request b
--> { stay: string; nights: string | null; price_band: string | null; local_window: string | null; seats: string | null }

--# then multirange columns come back as string
SELECT b.slots, b.blackout
FROM request b
--> { slots: string; blackout: string | null }

--# then a user-defined range column comes back as string
SELECT r.floors
FROM item r
--> { floors: string | null }

--# when range and multirange functions are applied
--# then range constructors and the * operator come back as string
SELECT
  tstzrange(b.stay_start, b.stay_start + interval '1 day') AS stay,
  daterange('2024-01-01', '2024-02-01', '[]') AS january,
  int4range(1, 10) * int4range(5, 20) AS overlap,
  b.stay_start
FROM (SELECT lower(stay) AS stay_start FROM request) b
--> { stay: string; january: string; overlap: string; stay_start: Date | null }

--# then lower() and upper() of a range are nullable, isempty() is boolean
SELECT lower(b.stay) AS starts, upper(b.nights) AS ends, isempty(b.stay) AS empty, b.stay @> now() AS current, lower_inf(b.nights) AS open_start
FROM request b
--> { starts: Date | null; ends: Date | null; empty: boolean; current: boolean; open_start: boolean | null }

--# then range_merge(), multirange() and multirange + come back as string
SELECT range_merge(b.slots) AS merged, multirange(b.nights) AS as_multi, b.slots + '{[20,30)}' AS more_slots
FROM request b
--> { merged: string; as_multi: string | null; more_slots: string }

--# then range_agg() and range_intersect_agg() are nullable
SELECT b.item_id, range_agg(b.stay) AS busy, range_intersect_agg(b.nights) AS common_nights
FROM request b
GROUP BY b.item_id
--> { item_id: number; busy: string | null; common_nights: string | null }
--~ busy is never null: stay is not null, and each group has a row

--# then unnest() of a multirange comes back as a range string
SELECT b.id, unnest(b.slots) AS slot
FROM request b
--> { id: number; slot: string }

--# then lower() and upper() of a multirange are nullable
SELECT lower(int4multirange(int4range(1, 3))) AS lo, upper(datemultirange()) AS hi
--> { lo: number | null; hi: Date | null }
--~ lo is never null: the multirange holds [1,3), whose lower bound is 1
