--# setup


--# when a SELECT has no FROM
--# then an aliased literal comes back under the alias
SELECT 1 as x
--> { x: number }

--# then an unnamed literal comes back as ?column?
SELECT 0
--> { '?column?': number }

--# then now() comes back as a non-null Date
SELECT now()
--> { now: Date }

--# then a string literal comes back as its literal type
SELECT 'a' AS a
--> { a: 'a' }

--# then NULL comes back as a nullable string
SELECT NULL AS nothing
--> { nothing: string | null }

--# then a string literal cast to text keeps its literal type
SELECT 'x'::text AS kept
--> { kept: 'x' }

--# then a string literal cast to char(2) comes back as a string
SELECT 'abc'::char(2) AS truncated
--> { truncated: string }
