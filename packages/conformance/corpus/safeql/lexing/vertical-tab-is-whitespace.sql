--# min_version 170000

--# setup
create table member (
  id int primary key,
  nickname text
);

--# when a vertical tab separates two words
--# then it is whitespace, like a space
select id,nicknamefrom member
--> { id: number; nickname: string | null }
