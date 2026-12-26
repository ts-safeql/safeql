import dedent from "dedent";
import { describe, expect, it } from "vitest";
import { CORPUS_ROOT, CorpusDirectoryHandle } from "../corpus.ts";
import type { ReservedSql, ThrowawayDatabaseHandle } from "../db.ts";
import { SERVER_URL, runWithSetupDatabase } from "../test-database.ts";
import { loadTables } from "./catalog.ts";
import { type SeedState, SeedDataProvisioner } from "./seed.ts";

const BASE_SETUP = new CorpusDirectoryHandle(CORPUS_ROOT).loadGroup(
  "safeql/basics/select-table-columns",
).setup;

interface Seeded {
  readonly emptyTables: readonly string[];
  readonly rows: string;
  readonly answer: readonly Record<string, unknown>[];
}

describe("SeedDataProvisioner", { skip: SERVER_URL === undefined }, () => {
  it("should give every table of the base schema a row in every seed state", async () => {
    // ARRANGE
    const states: SeedState[] = ["full", "finite", "sparse"];

    // ACT
    const emptyTables = await runInDatabase(BASE_SETUP, async (db) => {
      const seeded: string[][] = [];
      for (const state of states) seeded.push([...(await runSeed({ db, state })).emptyTables]);
      return seeded;
    });

    // ASSERT
    expect(emptyTables).toEqual([[], [], []]);
  });

  it("should give two databases with one schema the same rows, whatever their oids", async () => {
    // ARRANGE
    const state: SeedState = "full";

    // ACT
    const first = await runInDatabase(BASE_SETUP, (db) => runSeed({ db, state }));
    const second = await runInDatabase(BASE_SETUP, (db) => runSeed({ db, state }));

    // ASSERT
    expect(second.rows).toBe(first.rows);
  });

  it("should give a value set seeded second a fresh database's rows, sequences aside", async () => {
    // ARRANGE
    const state: SeedState = "finite";

    // ACT
    const afterEdge = await runInDatabase(BASE_SETUP, async (db) => {
      await runSeed({ db, state: "full" });
      return runSeed({ db, state });
    });

    const fresh = await runInDatabase(BASE_SETUP, (db) => runSeed({ db, state }));

    // ASSERT
    expect(afterEdge.rows).toBe(fresh.rows);
  }, 180_000);

  it("should retry a row that violates a unique key with fresh key values", async () => {
    // ARRANGE
    const setup = "create table team (name text primary key, size int not null)";

    // ACT
    const { answer } = await runInDatabase(setup, (db) => {
      return runSeed({
        db,
        state: "full",
        query: "select count(*)::int as count from team where name like 'z%'",
      });
    });

    const [first] = answer;

    // ASSERT
    expect(first.count).toBeGreaterThan(0);
  });

  it("should give rows to a table seeded before the table it references", async () => {
    // ARRANGE
    const setup = `
      create table member (id int primary key, team_id int not null);
      create table team (id int primary key, name text not null);
      alter table member add foreign key (team_id) references team (id);`;

    // ACT
    const { emptyTables } = await runInDatabase(setup, (db) => {
      return runSeed({ db, state: "full" });
    });

    // ASSERT
    expect(emptyTables).toEqual([]);
  });

  it("should never point a row of a self-referencing table to itself", async () => {
    // ARRANGE
    const setup = `
      create table member (
        id int generated always as identity primary key,
        manager_id int references member (id)
      )`;

    // ACT
    const { answer } = await runInDatabase(setup, (db) => {
      return runSeed({
        db,
        state: "full",
        query: "select count(*)::int as count from member where manager_id = id",
      });
    });

    const [first] = answer;

    // ASSERT
    expect(first.count).toBe(0);
  });

  it("should give a shaped value to a domain whose check refuses every ordinary text", async () => {
    // ARRANGE
    const setup = `
      create domain email as text check (value ~ '^[^@]+@[^@]+[.][^@]+$');
      create table member_email (email email not null);`;

    // ACT
    const { emptyTables } = await runInDatabase(setup, (db) => {
      return runSeed({ db, state: "full" });
    });

    // ASSERT
    expect(emptyTables).toEqual([]);
  });

  it("should seed a table when the setup puts its own || ahead of PostgreSQL's", async () => {
    // ARRANGE
    const setup = `
      create table member (id int primary key, name text not null);
      create schema shadow;
      create function shadow.join_text(text, text) returns text language sql as 'select null::text';
      create operator shadow.|| (leftarg = text, rightarg = text, function = shadow.join_text);
      set search_path = shadow, pg_catalog, public;`;

    // ACT
    const { emptyTables } = await runInDatabase(setup, (db) => runSeed({ db, state: "full" }));

    // ASSERT
    expect(emptyTables).toEqual([]);
  });

  it("should seed a key whose nullable columns are all NULL in the sparse state", async () => {
    // ARRANGE
    const setup = "create table member (team_id int not null, nickname text, score int)";

    // ACT
    const { answer } = await runInDatabase(setup, (db) => {
      return runSeed({
        db,
        state: "sparse",
        query: dedent`
          select count(*)::int as count
            from (select team_id from member group by team_id
                  having count(nickname) = 0 and count(score) = 0) as empty_groups
        `,
      });
    });

    const [first] = answer;

    // ASSERT
    expect(first.count).toBeGreaterThan(0);
  });

  it("should give rows to a table whose CHECK lists the allowed values", async () => {
    // ARRANGE
    const setup = dedent`
      create table request (
        status text not null check (status in ('open', 'closed')),
        channel varchar(10) check (channel = any (array['mail', 'phone']))
      )
    `;

    // ACT
    const { emptyTables } = await runInDatabase(setup, (db) => runSeed({ db, state: "full" }));

    // ASSERT
    expect(emptyTables).toEqual([]);
  });

  it("should give rows to a partition through the bounds of its partitioned table", async () => {
    // ARRANGE
    const setup = dedent`
      create table item_log (taken_at date not null) partition by range (taken_at);
      create table item_log_2025 partition of item_log
        for values from ('2025-01-01') to ('2026-01-01');
    `;

    // ACT
    const { emptyTables } = await runInDatabase(setup, (db) => runSeed({ db, state: "full" }));

    // ASSERT
    expect(emptyTables).toEqual([]);
  });

  it("should give the rows of a required self-reference another row to point to", async () => {
    // ARRANGE
    const setup = dedent`
      create table member (
        id int primary key,
        manager_id int not null references member (id)
      )
    `;

    // ACT
    const { answer } = await runInDatabase(setup, (db) => {
      return runSeed({
        db,
        state: "full",
        query: "select count(*) > 1 as filled, bool_or(manager_id = id) as self from member",
      });
    });

    // ASSERT
    expect(answer).toEqual([{ filled: true, self: false }]);
  });

  it("should keep a deferrable unique key unique", async () => {
    // ARRANGE
    const setup = "create table hold (seat int unique deferrable initially deferred, holder text)";

    // ACT
    const { answer } = await runInDatabase(setup, (db) => {
      return runSeed({
        db,
        state: "full",
        query: `select count(seat) > 1 as filled, count(*) = count(distinct seat) as ok from hold where seat > 0`,
      });
    });

    // ASSERT
    expect(answer).toEqual([{ filled: true, ok: true }]);
  });

  it("should give fresh values to a key column with a comma in its name", async () => {
    // ARRANGE
    const setup = 'create table team ("key, part" text primary key, size int not null)';

    // ACT
    const { answer } = await runInDatabase(setup, (db) => {
      return runSeed({
        db,
        state: "full",
        query: `select count(*) > 0 as filled from team where "key, part" like 'z%'`,
      });
    });

    // ASSERT
    expect(answer).toEqual([{ filled: true }]);
  });

  it("should fill the elements of an array domain and the fields of a composite", async () => {
    // ARRANGE
    const setup = dedent`
      create domain tag_list as text[];
      create type offer as (price int, labels tag_list);
      create table item (offer offer not null, offers offer[] not null, labels tag_list not null);
    `;

    // ACT
    const { answer } = await runInDatabase(setup, (db) => {
      return runSeed({
        db,
        state: "full",
        query: dedent`
          select bool_or((offer).price is not null) as price,
                 bool_or((offer).labels[1] is not null) as offer_label,
                 bool_or((offers[1]).price is not null) as array_price,
                 bool_or(labels[1] is not null) as label
            from item
        `,
      });
    });

    // ASSERT
    expect(answer).toEqual([{ price: true, offer_label: true, array_price: true, label: true }]);
  });

  it("should give an array column every sample of its element type", async () => {
    // ARRANGE
    const setup = dedent`
      create type status as enum ('open', 'closed');
      create table request (history status[] not null);
    `;

    // ACT
    const { answer } = await runInDatabase(setup, (db) => {
      return runSeed({
        db,
        state: "full",
        query: "select distinct unnest(history)::text as status from request order by 1",
      });
    });

    // ASSERT
    expect(answer).toEqual([{ status: "closed" }, { status: "open" }, { status: null }]);
  });

  it("should seed an enum whose only label is spelled like a number", async () => {
    // ARRANGE
    const setup = dedent`
      create type reading as enum ('NaN');
      create table sample (reading reading not null);
    `;

    // ACT
    const { emptyTables } = await runInDatabase(setup, (db) => runSeed({ db, state: "finite" }));

    // ASSERT
    expect(emptyTables).toEqual([]);
  });

  function runInDatabase<T>(
    setup: string,
    use: (db: ThrowawayDatabaseHandle) => Promise<T>,
  ): Promise<T> {
    return runWithSetupDatabase({ name: "seed-test", setup, use });
  }

  type RunSeedOptions = { db: ThrowawayDatabaseHandle; state: SeedState; query?: string };

  function runSeed({ db, state, query = "select 1" }: RunSeedOptions): Promise<Seeded> {
    return db.runInRolledBackTransaction(async (session) => {
      await new SeedDataProvisioner(session, state).seed();

      return {
        emptyTables: await listEmptyTables(session.connection),
        rows: await readRows(session.connection),
        answer: [...(await session.connection.unsafe(query))],
      };
    });
  }
});

async function listEmptyTables(connection: ReservedSql): Promise<string[]> {
  const empty: string[] = [];

  for (const table of await loadTables(connection)) {
    const [row] = await connection.unsafe<{ holds: boolean }[]>(
      `select exists (select from ${table.name}) as holds`,
    );

    if (!row.holds) {
      empty.push(table.name);
    }
  }

  return empty;
}

async function readRows(connection: ReservedSql): Promise<string> {
  const digests: string[] = [];

  for (const table of await loadTables(connection)) {
    const [row] = await connection.unsafe<{ digest: string }[]>(
      `select coalesce(md5(string_agg(r::text, e'\\n' order by r::text collate "C")), '') as digest
         from only ${table.name} r`,
    );

    digests.push(`${table.name} ${row.digest}`);
  }

  return digests.sort().join("\n");
}
