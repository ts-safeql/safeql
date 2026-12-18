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
  coupon text
);

create table request_item (
  request_id int not null,
  quantity int not null check (quantity > 0)
);

--# when mode() picks the most common value
--# then mode() of a non-null enum per group is one of the enum's labels
select member_id, mode() within group (order by status) as usual_status from request group by member_id
--> { member_id: number; usual_status: 'pending' | 'paid' | 'shipped' | 'cancelled' }

--# then mode() of a nullable column is nullable
select member_id, mode() within group (order by coupon) as usual_coupon from request group by member_id
--> { member_id: number; usual_coupon: string | null }

--# then mode() without GROUP BY is nullable, even over a column with no NULLs
select mode() within group (order by country) as main_country from member
--> { main_country: string | null }

--# when a hypothetical-set aggregate ranks a value
--# then rank() without GROUP BY is a non-null string
select rank(10) within group (order by quantity) as rank_of_ten from request_item
--> { rank_of_ten: string }

--# then dense_rank() per group is a non-null string
select request_id, dense_rank(3) within group (order by quantity desc) as place from request_item group by request_id
--> { request_id: number; place: string }

--# then percent_rank() without GROUP BY is a non-null number
select percent_rank(100.00) within group (order by price) as share_below from item
--> { share_below: number }

--# then cume_dist() per group is a number, even over a nullable column
select category, cume_dist(500) within group (order by weight_g) as share_at_or_below from item group by category
--> { category: string | null; share_at_or_below: number }

--# then rank() over two ordering columns is a non-null string
select rank('Ann', 'NO') within group (order by name, country) as r from member
--> { r: string }
