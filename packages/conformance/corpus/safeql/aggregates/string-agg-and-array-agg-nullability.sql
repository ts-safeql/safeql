--# setup
create table member (
  name text not null,
  email text,
  country text not null
);

create table item (
  category text,
  tags text[] not null default '{}'
);

create table request (
  id int primary key,
  member_id int not null,
  placed_at timestamptz not null,
  coupon text
);

--# when string_agg() is taken per group
--# then string_agg() of a not-null column is non-null
select country, string_agg(name, ', ' order by name) as names from member group by country
--> { country: string; names: string }

--# then string_agg() of a nullable column is nullable
select country, string_agg(email, ', ') as emails from member group by country
--> { country: string; emails: string | null }

--# when array_agg() is taken
--# then array_agg() per group is a non-null number array
select member_id, array_agg(id order by placed_at) as request_ids from request group by member_id
--> { member_id: number; request_ids: number[] }

--# then array_agg() of a nullable column has nullable elements
select member_id, array_agg(coupon) as coupons from request group by member_id
--> { member_id: number; coupons: (string | null)[] }

--# then array_agg(DISTINCT) without GROUP BY is nullable
select array_agg(distinct country) as countries from member
--> { countries: string[] | null }

--# then array_agg() of an array column per group is a 2D array
select category, array_agg(tags) as tag_sets from item group by category
--> { category: string | null; tag_sets: string[][] }

--# when string_agg(DISTINCT) is ordered without GROUP BY
--# then string_agg() is nullable
select string_agg(distinct country, ',' order by country) as countries from member
--> { countries: string | null }
