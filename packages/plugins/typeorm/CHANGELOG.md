# @ts-safeql/plugin-typeorm

## 6.2.4

### Patch Changes

- 807d3e4: Conditions in `Brackets` and `NotBrackets` of a TypeORM query builder are now checked. SafeQL used to skip the whole query:

  ```ts
  members
    .createQueryBuilder("m")
    .where(
      new Brackets((qb) => {
        // 🔴 Before: no error
        // 🟢 After: column m.nmae does not exist
        qb.where("m.nmae = :name", { name }).orWhere("m.nickname = :name", { name });
      }),
    )
    .getMany();
  ```

  Brackets that come from a function or a constant are checked too, and an error in them is underlined where you add them. A query is still skipped when its brackets add conditions in an `if` or a loop.

  A condition function that sets a value in a `const`, such as `const added = qb.setParameter("age", 18)`, no longer gets a false error.

- 3714bc3: An error in a TypeORM query builder is now underlined where it is, instead of at the whole query:

  ```ts
  dataSource
    .getRepository(Member)
    .createQueryBuilder("member")
    .where("member.name = :name", { name })
    // 🔴 Before: every line of the query is underlined
    // 🟢 After: only "member.role = 'admin'" is
    .andWhere("member.role = 'admin'")
    .getMany();
  // Invalid Query: invalid input value for enum role: "admin"
  ```

  An error that isn't in a condition, such as a column that the entity has and the table doesn't, is underlined at `getMany`. In a Kysely query, that is `execute`, or the `sql` part when there is only one.

  If you turned such an error off with an `eslint-disable-next-line` comment, move the comment to the line above the new place.

- @ts-safeql/plugin-utils@6.2.4

## 6.2.3

### Patch Changes

- @ts-safeql/plugin-utils@6.2.3

## 6.2.2

### Patch Changes

- Updated dependencies [9dd878e]
- Updated dependencies [ae2296f]
- Updated dependencies [321b51f]
  - @ts-safeql/plugin-utils@6.2.2

## 6.2.1

### Patch Changes

- c910e28: Check both sides of a `? :` in a TypeORM query. SafeQL skipped the whole query before.

  ```ts
  // 🔴 Before: nothing is reported
  // 🟢 After: column m.agee does not exist
  members
    .createQueryBuilder("m")
    .where(isAdult ? "m.agee > 18" : "m.visits > 0")
    .getMany();
  ```

- 2d98b3f: Check TypeORM conditions that are written as a function, so you can share them between queries. SafeQL skipped the whole query before.

  ```ts
  const isOlder = (age: number) => (qb: SelectQueryBuilder<Member>) => {
    qb.setParameters({ age });
    return `${qb.alias}.agee > :age`;
  };

  // 🔴 Before: nothing is reported
  // 🟢 After: column m.agee does not exist
  members.createQueryBuilder("m").where(isOlder(18)).getMany();
  ```

- a9ec187: Check query builders on an `EntitySchema`. SafeQL skipped them before.

  ```ts
  const members = dataSource.getRepository(MemberSchema);

  // 🔴 Before: nothing is reported
  // 🟢 After: column m.agee does not exist
  members.createQueryBuilder("m").where("m.agee > 18").getMany();
  ```

- 5c8cd6a: Check more TypeORM queries that get their SQL from a helper: one whose default value uses another argument, and one that uses its arguments in a subquery.

  ```ts
  const isAdult = (alias: string, column = `${alias}.agee`) => `${column} > 18`;

  // 🔴 Before: nothing is reported
  // 🟢 After: column m.agee does not exist
  members.createQueryBuilder("m").where(isAdult("m")).getMany();
  ```

- be02ac0: Check a condition function that you add to a TypeORM query from elsewhere, such as in a filter that gets the query as a parameter.

  ```ts
  const isOlder = (age: number) => (qb: SelectQueryBuilder<Member>) => {
    qb.setParameters({ age });
    return `${qb.alias}.agee > :age`;
  };

  function filterByAge(query: SelectQueryBuilder<Member>) {
    // 🔴 Before: nothing is reported
    // 🟢 After: column entity.agee does not exist
    query.andWhere(isOlder(18));
  }
  ```

- 1ffeecd: Check TypeORM conditions that get their SQL from a helper function. SafeQL skipped the whole query before.

  ```ts
  const isAdult = (alias: string) => `${alias}.agee > 18`;

  // 🔴 Before: nothing is reported
  // 🟢 After: column m.agee does not exist
  members.createQueryBuilder("m").where(isAdult("m")).getMany();
  ```

- @ts-safeql/plugin-utils@6.2.1

## 6.2.0

### Minor Changes

- 66977a6: New plugin: check TypeORM queries. It covers `query()`, the `sql` tag and query builder chains, and can build the database from your migration classes. See [the docs](https://safeql.dev/compatibility/typeorm.html).

  ```ts
  // typeorm({ dataSource: "src/data-source.ts" })
  // 🔴 Before: not checked
  // 🟢 After:  column m.age does not exist
  members.createQueryBuilder("m").where("m.age > 18").getMany();
  ```

### Patch Changes

- Updated dependencies [66977a6]
  - @ts-safeql/plugin-utils@6.2.0
