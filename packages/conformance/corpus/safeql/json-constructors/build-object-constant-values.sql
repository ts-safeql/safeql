--# setup


--# when a built object gets constant arguments
--# then the query fails because the argument count is odd
SELECT jsonb_build_object('key') as col
--> !! json-object-odd-arguments: argument list must have even number of elements\nHint: The arguments of jsonb_build_object() must consist of alternating keys and values.

--# then nested constant objects are typed with their literal values
SELECT jsonb_build_object('deeply', jsonb_build_object('nested', 'object'))
--> { jsonb_build_object: { deeply: { nested: 'object' } } }

--# then an array of integer literals comes back as number[]
SELECT json_build_object('id', array[1,2,3])
--> { json_build_object: { id: number[] } }
