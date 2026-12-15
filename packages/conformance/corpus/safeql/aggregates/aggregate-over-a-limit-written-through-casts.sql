--# when a derived table under an aggregate casts its LIMIT to bits and back
--# then max() is nullable, as the cast can turn the number into zero
SELECT max('a') AS largest FROM (SELECT 1 LIMIT (2::bit(1)::int)) one
--> { largest: string | null }

--# when a derived table under an aggregate casts LIMIT and OFFSET to integers
--# then max() is non-null, as the numbers stay as written
SELECT max(1) AS largest FROM (SELECT 1 LIMIT 1::bigint OFFSET 0::int) one
--> { largest: number }
