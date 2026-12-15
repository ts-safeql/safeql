--# when array_agg() reads the rows of a UNION
--# then array_agg() over a UNION with an unfiltered branch is non-null
select array_agg(val) as values from (select 'a' as val union select 'b' as val where false) t1
--> { values: string[] }

--# then array_agg() over a UNION in a WITH query is a non-null text array
with foo as (select 'a' as val union select 'b' as val) select array_agg(val) as values from foo
--> { values: string[] }
