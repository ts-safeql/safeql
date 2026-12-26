--# setup
create table item (
  id bigserial primary key,
  published boolean not null default false,
  published_at timestamptz,
  constraint item_published_has_date check (not published or published_at is not null)
);

--# when a CHECK requires published_at once published is true
--# then published_at in RETURNING is a nullable Date
insert into item (published, published_at) values (true, $1) returning published, published_at
--> { published: boolean; published_at: Date | null }
--~ published_at is never null: the CHECK refuses a published item without a date
