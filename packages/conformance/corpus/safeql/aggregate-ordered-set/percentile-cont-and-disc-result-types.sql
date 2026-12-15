--# setup
create type request_status as enum ('pending', 'paid', 'shipped', 'cancelled');
create domain price as numeric(10, 2) check (value >= 0);

create table member (
  name text not null,
  country text not null
);

create table item (
  price price not null,
  category text,
  weight_g int
);

create table request (
  member_id int not null,
  status request_status not null,
  placed_at timestamptz not null,
  shipped_at timestamptz
);

create table request_item (
  request_id int not null,
  quantity int not null check (quantity > 0),
  unit_price price not null
);

--# when percentile_cont() takes one fraction
--# then the median without GROUP BY is nullable
select percentile_cont(0.5) within group (order by price) as median from item
--> { median: number | null }

--# then the median of a non-null column per group is a non-null number
select request_id, percentile_cont(0.5) within group (order by quantity) as median from request_item group by request_id
--> { request_id: number; median: number }

--# then the 90th percentile of a nullable column is nullable
select category, percentile_cont(0.9) within group (order by weight_g) as p90 from item group by category
--> { category: string | null; p90: number | null }

--# then the median of a nullable timestamp gap is a nullable interval string
select member_id, percentile_cont(0.5) within group (order by shipped_at - placed_at) as median_wait from request group by member_id
--> { member_id: number; median_wait: string | null }

--# when percentile_cont() takes an array of fractions
--# then the quartiles without GROUP BY are a nullable number array
select percentile_cont(array[0.25, 0.5, 0.75]) within group (order by quantity) as quartiles from request_item
--> { quartiles: number[] | null }

--# then the bounds per group are a non-null number array
select request_id, percentile_cont(array[0.1, 0.9]) within group (order by quantity) as bounds from request_item group by request_id
--> { request_id: number; bounds: number[] }

--# when percentile_disc() picks an input value
--# then the median of a numeric domain per group is a non-null string
select request_id, percentile_disc(0.5) within group (order by unit_price) as median_price from request_item group by request_id
--> { request_id: number; median_price: string }

--# then the middle text value per group is a non-null string
select country, percentile_disc(0.5) within group (order by name) as middle_name from member group by country
--> { country: string; middle_name: string }

--# then the enum result without GROUP BY is nullable
select percentile_disc(0.5) within group (order by status) as typical from request
--> { typical: 'pending' | 'paid' | 'shipped' | 'cancelled' | null }

--# then an array of fractions over timestamps is a non-null Date array
select member_id, percentile_disc(array[0.5, 1.0]) within group (order by placed_at) as points from request group by member_id
--> { member_id: number; points: Date[] }

--# then a parameter fraction makes the per-group result nullable
select request_id, percentile_disc($1::float8) within group (order by quantity) as at_fraction from request_item group by request_id
--> { request_id: number; at_fraction: number | null }
