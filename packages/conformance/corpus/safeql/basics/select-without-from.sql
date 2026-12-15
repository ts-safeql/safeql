--# setup


--# when a SELECT has no FROM
--# then an aliased literal comes back under the alias
SELECT 1 as x
--> { x: number }

--# then an unnamed literal comes back as ?column?
SELECT 0
--> { '?column?': number }

--# then a string literal comes back as its literal type
SELECT 'a' AS a
--> { a: 'a' }

--# then NULL comes back as a nullable string
SELECT NULL AS nothing
--> { nothing: string | null }

--# then a string literal cast to text keeps its literal type
SELECT 'x'::text AS kept
--> { kept: 'x' }
