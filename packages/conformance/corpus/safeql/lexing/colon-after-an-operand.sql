--# setup
create table member (
  id int primary key,
  tags text[]
);

--# when a colon follows an operand inside brackets
--# then it separates the bounds of an array slice
select tags[1:2] as firsts, tags[2:] as rest from member
--> { firsts: string[] | null; rest: string[] | null }

--# then an omitted lower bound gives a slice too
select tags[:2] as firsts from member
--> { firsts: string[] | null }

--# when a colon follows a key in json_object()
--# then it separates the key from its value
select json_object('id' : id, 'tags' : tags) as doc from member
--> { doc: { id: number; tags: string[] | null } }
