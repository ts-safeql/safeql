--# setup
create type request_status as enum ('pending', 'paid', 'shipped', 'cancelled');
create domain price as numeric(10, 2) check (value >= 0);
create domain sku as text check (value ~ '^[A-Z]{3}-[0-9]+$');

create table member (
  name text not null,
  email text,
  country text not null
);

create table item (
  sku sku not null,
  price price not null,
  discount price,
  category text
);

create table request (
  member_id int not null,
  status request_status not null,
  placed_at timestamptz not null,
  shipped_at timestamptz
);

--# when min() or max() is taken
--# then only max(email) is nullable
select country, min(name) as first_name, max(email) as last_email from member group by country
--> { country: string; first_name: string; last_email: string | null }

--# then min() and max() of an enum come back as the enum labels
select member_id, min(status) as lowest, max(status) as highest from request group by member_id
--> { member_id: number; lowest: 'pending' | 'paid' | 'shipped' | 'cancelled'; highest: 'pending' | 'paid' | 'shipped' | 'cancelled' }

--# then min() and max() of a domain without GROUP BY are nullable
select min(price) as cheapest, max(discount) as deepest from item
--> { cheapest: string | null; deepest: string | null }

--# then max() of timestamptz columns is a Date, nullable only for shipped_at
select member_id, max(placed_at) as last_request, max(shipped_at) as last_shipment from request group by member_id
--> { member_id: number; last_request: Date; last_shipment: Date | null }

--# then min() of a text domain per group is a string
select category, min(sku) as first_sku from item group by category
--> { category: string | null; first_sku: string }
