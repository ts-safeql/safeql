# @ts-safeql/plugin-pglite

## 6.2.4

### Patch Changes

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

- @ts-safeql/plugin-utils@6.2.1

## 6.2.0

### Minor Changes

- 66977a6: New plugin: check queries without a PostgreSQL server. It applies your `.sql` or Kysely migrations to [PGlite](https://pglite.dev), which runs inside Node.js. For Kysely migrations, use `plugins: [pglite(), kysely()]`.

  ```js
  safeql.configs.connections({
    // 🔴 Before: databaseUrl: "postgres://localhost:5432/app",
    // 🟢 After:
    migrationsDir: "./migrations",
    plugins: [pglite()],
    targets: [{ tag: "sql" }],
  });
  ```

### Patch Changes

- Updated dependencies [66977a6]
  - @ts-safeql/plugin-utils@6.2.0
