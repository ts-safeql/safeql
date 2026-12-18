--# setup
create domain quantity as int not null check (value >= 0);

create table item (
  team_id int not null,
  on_hand quantity,
  reserved int
);

insert into item values (-1, 0, null);

--# when the aggregate argument is a COALESCE, NULLIF or GREATEST
--# then sum() of COALESCE(reserved, 0) comes back as a non-null string
select team_id, sum(coalesce(reserved, 0)) as reserved from item group by team_id
--> { team_id: number; reserved: string }

--# then max() of NULLIF is nullable
select team_id, max(nullif(on_hand, 0)) as top_nonzero from item group by team_id
--> { team_id: number; top_nonzero: number | null }

--# then sum() of GREATEST with a constant is non-null
select team_id, sum(greatest(on_hand - reserved, 0)) as free from item group by team_id
--> { team_id: number; free: string }
