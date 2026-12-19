--# setup
create type request_status as enum ('pending', 'paid', 'shipped', 'cancelled');

create table member (
  name text not null,
  country text not null
);

create table item (
  price numeric(10, 2) not null,
  category text,
  weight_g int
);

create table request (
  member_id int not null,
  status request_status not null,
  coupon text
);

insert into member values ('Ann', 'NO');
insert into item values (20, null, 500), (30, 'desk', 150);
insert into request values (1, 'paid', null);

--# when HAVING needs the value of an ordered-set aggregate
--# then mode() without GROUP BY is non-null, since the rows reach it
select mode() within group (order by country) as main_country from member having mode() within group (order by country) <> ''
--> { main_country: string }

--# then max() beside it is non-null too
select max(price) as top, percentile_cont(0.5) within group (order by price) as median from item having percentile_cont(0.5) within group (order by price) > 10
--> { top: string; median: number }

--# then the percentile_disc() the HAVING compares is never NULL in the select list
select category, percentile_disc(0.5) within group (order by weight_g) as typical from item group by category having percentile_disc(0.5) within group (order by weight_g) > 100
--> { category: string | null; typical: number }

--# when HAVING does not need the value of an ordered-set aggregate
--# then mode() tested with IS DISTINCT FROM stays nullable
select mode() within group (order by coupon) as usual_coupon from request having mode() within group (order by coupon) is distinct from 'none'
--> { usual_coupon: string | null }
