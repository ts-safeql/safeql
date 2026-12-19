--# setup

create table member (
  id int primary key,
  handle text,
  bio text
);

create table item (
  id bigserial primary key,
  member_id int not null references member (id),
  title text not null,
  slug text not null,
  body text,
  word_count int generated always as (coalesce(array_length(regexp_split_to_array(body, '\s+'), 1), 0)) stored,
  published boolean not null default false
);
create function item_fill_slug() returns trigger language plpgsql as $$
begin
  if new.slug is null then
    new.slug := lower(regexp_replace(new.title, '[^a-zA-Z0-9]+', '-', 'g'));
  end if;
  return new;
end
$$;
create trigger item_fill_slug before insert on item
  for each row execute function item_fill_slug();

create table member_slug (
  member_id int primary key,
  slug text not null,
  updated_at timestamptz not null
);
create function member_slug_fill() returns trigger language plpgsql as $$
begin
  new.slug := coalesce(new.slug, 'member-' || new.member_id);
  new.updated_at := now();
  return new;
end
$$;
create trigger member_slug_fill before insert or update on member_slug
  for each row execute function member_slug_fill();

create table post (
  id int not null,
  region text not null,
  title text not null,
  subtitle text
) partition by list (region);
create table post_eu partition of post for values in ('eu');
create table post_us partition of post for values in ('us');
create function post_fill_title() returns trigger language plpgsql as $$
begin
  new.title := coalesce(new.title, 'untitled');
  return new;
end
$$;
create trigger post_us_fill_title before insert on post_us
  for each row execute function post_fill_title();

insert into member values (-1, 'ann', null);
insert into post values (1, 'eu', 'Hello', null);

--# when a BEFORE INSERT trigger fills an omitted NOT NULL column
--# then INSERT returns the omitted slug as a string
insert into item (member_id, title) values (1, 'Hello World') returning id, slug, word_count, published
--> { id: string; slug: string; word_count: number; published: boolean }
--~ runtime error: insert or update on table "item" violates foreign key constraint "item_member_id_fkey" (23503)

--# then INSERT SELECT returns slug as a string and body as nullable
insert into item (member_id, title, body)
select a.id, 'Welcome ' || a.handle, a.bio from member a
returning slug, body, word_count
--> { slug: string; body: string | null; word_count: number }

--# then an upsert returns the trigger-filled slug as a string
insert into item (id, member_id, title) values (1, 1, 'Hi')
on conflict (id) do update set title = excluded.title, body = excluded.body
returning slug, body
--> { slug: string; body: string | null }
--~ runtime error: insert or update on table "item" violates foreign key constraint "item_member_id_fkey" (23503)

--# when a BEFORE trigger overwrites columns given null
--# then INSERT of null slug and updated_at returns both as non-null
insert into member_slug (member_id, slug, updated_at) values (1, null, null) returning *
--> { member_id: number; slug: string; updated_at: Date }

--# then UPDATE setting slug to null returns slug as non-null
update member_slug set slug = null where member_id = $1 returning slug, updated_at
--> { slug: string; updated_at: Date }

--# when an UPDATE moves a row into a partition with a BEFORE INSERT trigger
--# then subtitle is nullable though the same parameter fills title
update post set region = 'us', title = $1, subtitle = $1 where region = 'eu' returning title, subtitle
--> { title: string; subtitle: string | null }
