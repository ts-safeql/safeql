--# setup
CREATE TABLE member (email varchar(80) NOT NULL);

--# when text literals are concatenated
--# then || of two literals gives text
SELECT 'foo' || 'bar'
--> { '?column?': string }

--# when a pattern is matched
--# then LIKE gives a boolean
SELECT 'foo' LIKE 'f%'
--> { '?column?': boolean }

--# then LIKE on a VALUES column gives a boolean
SELECT records.value LIKE '1' AS result
      FROM (VALUES ('1')) AS records (value)
--> { result: boolean }

--# then NOT LIKE gives a boolean
SELECT 'foo' NOT LIKE 'f%'
--> { '?column?': boolean }

--# then ILIKE gives a boolean
SELECT 'foo' ILIKE 'F%'
--> { '?column?': boolean }

--# then NOT ILIKE gives a boolean
SELECT 'foo' NOT ILIKE 'F%'
--> { '?column?': boolean }

--# then SIMILAR TO gives a boolean
SELECT 'foo' SIMILAR TO 'f.*'
--> { '?column?': boolean }

--# then NOT SIMILAR TO gives a boolean
SELECT 'foo' NOT SIMILAR TO 'f.*'
--> { '?column?': boolean }

--# when a pattern match sits inside jsonb_build_object()
--# then NOT LIKE on a varchar column gives a boolean field
SELECT jsonb_build_object('key', email NOT LIKE '%@example.com') AS col FROM member
--> { col: { key: boolean } }
