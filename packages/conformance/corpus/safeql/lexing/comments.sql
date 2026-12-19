--# setup
create table member (
  id int primary key,
  nickname text
);

--# when a line comment ends in a carriage return
--# then the text after the carriage return is part of the query
select id -- the member's id, nickname from member
--> { id: number; nickname: string | null }

--# when a block comment holds another block comment
--# then the comment ends at the close that matches its open
select id /* outer /* inner */ still a comment */, nickname from member
--> { id: number; nickname: string | null }
