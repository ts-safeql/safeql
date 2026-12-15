--# when a UNION converts a string literal to the type of its other arm
--# then a numeric arm rewrites '001' to 1, so it is a nullable string
SELECT '001' AS code UNION ALL SELECT NULL::numeric
--> { code: string | null }

--# then a uuid arm lowercases the literal, so it is a nullable string
SELECT 'A0EEBC99-9C0B-4EF8-BB6D-6BB9BD380A11' AS id UNION ALL SELECT NULL::uuid
--> { id: string | null }

--# then a text arm leaves the literal as written
SELECT 'a' AS code UNION ALL SELECT NULL::text
--> { code: 'a' | null }
