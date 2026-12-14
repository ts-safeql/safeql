--# setup


--# when a SELECT has no FROM
--# then an aliased literal comes back under the alias
SELECT 1 as x
--> { x: number }

--# then an unnamed literal comes back as ?column?
SELECT 0
--> { '?column?': number }

--# then NULL comes back as a nullable string
SELECT NULL AS nothing
--> { nothing: string | null }
