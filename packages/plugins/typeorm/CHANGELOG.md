# @ts-safeql/plugin-typeorm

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
