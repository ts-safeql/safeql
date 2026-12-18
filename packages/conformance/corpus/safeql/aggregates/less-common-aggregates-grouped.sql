--# setup
create type request_status as enum ('pending', 'paid', 'shipped', 'cancelled');
create domain price as numeric(10, 2) check (value >= 0);
create domain rating as smallint not null check (value between 1 and 5);

create table request (
  member_id int not null,
  status request_status not null,
  note text
);

create table request_item (
  request_id int not null,
  quantity int not null check (quantity > 0),
  unit_price price not null,
  gift_wrap boolean
);

create table note (
  id int primary key,
  item_id int not null,
  stars rating,
  helpful_votes bigint
);

--# when a less common aggregate is taken per group
--# then only bool_and() of the nullable gift_wrap column is nullable
select request_id, bool_and(gift_wrap) as all_wrapped, bool_or(quantity > 1) as any_multi from request_item group by request_id
--> { request_id: number; all_wrapped: boolean | null; any_multi: boolean }

--# then bit_and(), bit_or() and bit_xor() of a not-null column are non-null
select request_id, bit_and(quantity) as a, bit_or(quantity) as o, bit_xor(quantity) as x from request_item group by request_id
--> { request_id: number; a: number; o: number; x: number }

--# then any_value() is nullable only for a nullable column
select member_id, any_value(status) as some_status, any_value(note) as some_note from request group by member_id
--> { member_id: number; some_status: 'pending' | 'paid' | 'shipped' | 'cancelled'; some_note: string | null }

--# then stddev() and variance() of a not-null domain are nullable
select item_id, stddev(stars) as sd, stddev_pop(stars) as sd_pop, variance(stars) as var, var_pop(stars) as var_pop from note group by item_id
--> { item_id: number; sd: string | null; sd_pop: string | null; var: string | null; var_pop: string | null }
--~ sd_pop is never null: stddev_pop() is NULL only over no rows, and the rating domain rejects NULL
--~ var_pop is never null: var_pop() is NULL only over no rows, and the rating domain rejects NULL

--# then every regression aggregate except regr_count() is nullable
select item_id, corr(stars, helpful_votes) as c, covar_pop(stars, id) as cp, covar_samp(stars, id) as cs, regr_count(stars, helpful_votes) as rc, regr_slope(stars, id) as slope from note group by item_id
--> { item_id: number; c: number | null; cp: number | null; cs: number | null; rc: string; slope: number | null }
--~ cp is never null: covar_pop() is NULL only over no rows, and stars and id are not null

--# when a statistic is taken per group over not-null columns
--# then only the sample variants stddev_samp() and var_samp() are nullable
select request_id, stddev_samp(quantity) as sd, stddev_pop(quantity) as sd_pop, var_samp(quantity) as vs, var_pop(quantity) as vp from request_item group by request_id
--> { request_id: number; sd: string | null; sd_pop: string; vs: string | null; vp: string }

--# then regr_r2() and regr_intercept() are the only nullable regressions
select request_id, regr_r2(quantity, unit_price) as r2, regr_sxx(quantity, unit_price) as sxx, regr_syy(quantity, unit_price) as syy, regr_sxy(quantity, unit_price) as sxy, regr_intercept(quantity, unit_price) as b, regr_avgy(quantity, unit_price) as avgy, covar_pop(quantity, unit_price) as cp from request_item group by request_id
--> { request_id: number; r2: number | null; sxx: number; syy: number; sxy: number; b: number | null; avgy: number; cp: number }
