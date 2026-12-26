import { rules } from "@ts-safeql/eslint-plugin";
import { TestDatabaseProvisioner } from "@ts-safeql/test-utils";
import { createPluginRuleTester } from "@ts-safeql/test-utils/rule-tester";
import dedent from "dedent";
import path from "path";
import { afterAll, beforeAll, describe } from "vitest";

type Database = "catalog" | "billing";

type TagTarget = { tag: string; skipTypeAnnotations?: boolean };

type ConnectionOptions = { names?: string[]; targets?: TagTarget[] };

const PLUGIN_PACKAGE = path.resolve(__dirname, "../src/index.ts");
const SQL_TARGETS = [{ tag: "sql", skipTypeAnnotations: true }];

const ruleTester = createPluginRuleTester(path.resolve(__dirname, "./ts-fixture"));
const provisioner = new TestDatabaseProvisioner();

const databaseNames = {
  catalog: provisioner.generateDatabaseName(),
  billing: provisioner.generateDatabaseName(),
  broken: provisioner.generateDatabaseName(),
};

const catalog = toConnection("catalog", { names: ["catalog"], targets: SQL_TARGETS });
const billing = toConnection("billing", { names: ["billing"], targets: SQL_TARGETS });

const defaultCatalog = toConnection("catalog", { names: ["default", "catalog"] });

const CATALOG_FIRST = [{ connections: [catalog, billing] }];

const INVOICE_QUERY = 'query<{ id: number }[]>("SELECT id FROM invoice")';
const TEAM_QUERY = 'query<{ id: number }[]>("SELECT id FROM team")';

afterAll(async () => {
  await Promise.all(Object.values(databaseNames).map((name) => provisioner.removeDatabase(name)));
});

describe("the entities of ready databases", () => {
  const names = {
    catalog: provisioner.generateDatabaseName(),
    billing: provisioner.generateDatabaseName(),
  };

  const toReadyConnection = (database: Database) => ({
    databaseUrl: provisioner.buildDatabaseUrl(names[database]),
    plugins: [toPlugin(database, [database])],
  });

  beforeAll(async () => {
    const databases = [
      { databaseName: names.catalog, table: "team" },
      { databaseName: names.billing, table: "invoice" },
    ];

    for (const { databaseName, table } of databases) {
      const { sql } = await provisioner.create({ databaseName });
      await sql`CREATE TABLE ${sql(table)} (id INTEGER PRIMARY KEY)`;
      await sql.end();
    }
  });

  afterAll(async () => {
    await provisioner.removeDatabase(names.catalog);
    await provisioner.removeDatabase(names.billing);
  });

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      {
        name: "should read the data source files without building a database",
        options: [{ connections: [toReadyConnection("catalog"), toReadyConnection("billing")] }],
        code: toSource(`db.getRepository(Invoice).${INVOICE_QUERY};`),
      },
    ],
    invalid: [],
  });
});

describe("the database a query belongs to", () => {
  const accept = (name: string, code: string) => {
    return { name: `should ${name}`, options: CATALOG_FIRST, code: toSource(code) };
  };

  ruleTester.run("check-sql by the injected name", rules["check-sql"], {
    valid: [
      accept(
        "read the injected expression when its value is a word every database uses",
        dedent`
          enum BillingConnection { READER = "default" }

          ${toService(
            "@InjectEntityManager(BillingConnection.READER) private readonly manager: EntityManager",
            `this.manager.${INVOICE_QUERY}`,
          )}
        `,
      ),
      accept(
        "read the value of an injected constant",
        dedent`
          const CONNECTION = "billing-reader";

          export class Service {
            @InjectDataSource(CONNECTION) private readonly db!: DataSource;

            run = () => this.db.${INVOICE_QUERY};
          }
        `,
      ),
      accept(
        "put it before the entity",
        toService(
          '@InjectRepository(Team, "billing") private readonly teams: Repository<Team>',
          `this.teams.${INVOICE_QUERY}`,
        ),
      ),
      accept(
        "put it before the name of the property",
        toService(
          '@InjectDataSource("billing") private readonly catalogDb: DataSource',
          `this.catalogDb.${INVOICE_QUERY}`,
        ),
      ),
      accept(
        "use the next signal when it names two databases",
        toService(
          '@InjectRepository(Invoice, "catalog_billing") private readonly invoices: Repository<Invoice>',
          `this.invoices.${INVOICE_QUERY}`,
        ),
      ),
      accept(
        "read the name a repository class gets its data source by",
        dedent`
          export class EntryRepository extends Repository<AuditEntry> {
            constructor(@InjectDataSource("billing") dataSource: DataSource) {
              super(AuditEntry, dataSource.createEntityManager());
            }

            findInvoices = () => this.${INVOICE_QUERY};
          }

          declare const module: { get<T>(type: { new (dataSource: DataSource): T }): T };
          declare const repositories: { entries: EntryRepository };
          export const findInvoices = (entries?: EntryRepository) => entries?.${INVOICE_QUERY};
          module.get(EntryRepository).${INVOICE_QUERY};
          repositories.entries.${INVOICE_QUERY};
        `,
      ),
      accept(
        "read the data source a repository class passes to TypeORM",
        dedent`
          export class EntryRepository extends Repository<AuditEntry> {
            constructor() {
              super(AuditEntry, billingDb.createEntityManager());
            }

            findInvoices = () => this.${INVOICE_QUERY};
          }

          const entries = new EntryRepository();
          entries.${INVOICE_QUERY};
        `,
      ),
      accept(
        "read the tokens of a test module",
        dedent`
          declare const module: { get<T>(token: string): T };
          let source: DataSource;
          let entries: Repository<AuditEntry>;

          beforeAll(async () => {
            source = module.get(getDataSourceToken("billing"));
            entries = module.get(getRepositoryToken(AuditEntry, "billing"));
          });

          declare function beforeAll(run: () => Promise<void>): void;
          export const run = () => [source.${INVOICE_QUERY}, entries.${INVOICE_QUERY}];
        `,
      ),
      accept(
        "read the token of a provider of the project",
        toService(
          '@Inject("BILLING_DATA_SOURCE") private readonly db: DataSource',
          `this.db.${INVOICE_QUERY}`,
        ),
      ),
      {
        name: "should read a name in a script without upper and lower case",
        options: [{ connections: [catalog, toConnection("billing", { names: ["請求"] })] }],
        code: toSource(
          toService(
            '@InjectDataSource("請求") private readonly db: DataSource',
            `this.db.${INVOICE_QUERY}`,
          ),
        ),
      },
      {
        name: "should read an injection without a name as the database called default",
        options: [{ connections: [billing, defaultCatalog] }],
        code: toSource(
          toService(
            "@InjectDataSource() private readonly billingDb: DataSource",
            `this.billingDb.${TEAM_QUERY}`,
          ),
        ),
      },
    ],
    invalid: [
      {
        name: "should report a table of the other database",
        options: CATALOG_FIRST,
        code: toSource(
          toService(
            '@InjectDataSource("billing") private readonly db: DataSource',
            `this.db.${TEAM_QUERY}`,
          ),
        ),
        errors: toMissing("team", 'Checked against "billing": it is injected with "billing".'),
      },
    ],
  });

  ruleTester.run("check-sql by the entity", rules["check-sql"], {
    valid: [
      accept(
        "read the entity of an injected repository",
        toService(
          "@InjectRepository(Invoice) private readonly invoices: Repository<Invoice>",
          `this.invoices.${INVOICE_QUERY}`,
        ),
      ),
      accept(
        "read the entity of a repository class",
        dedent`
          class BaseRepository<T extends object> extends Repository<T> {}

          export class InvoiceRepository extends BaseRepository<Invoice> {
            run = () => this.${INVOICE_QUERY};
          }
        `,
      ),
      accept(
        "read the entity of an extended repository",
        dedent`
          export const invoices = db.getRepository(Invoice).extend({
            findAll() {
              return this.${INVOICE_QUERY};
            },
          });

          export const run = () => invoices.${INVOICE_QUERY};
        `,
      ),
      accept(
        "tell apart entities that share a name",
        dedent`
          declare const billingMembers: Repository<Member>;
          declare const members: Repository<BillingMember>;
          billingMembers.${TEAM_QUERY};
          members.${INVOICE_QUERY};
        `,
      ),
      accept(
        "put it before the name of the variable",
        dedent`
          export const run = (catalogRows: Repository<Invoice>) => {
            return [catalogRows.${INVOICE_QUERY}, catalogRows.manager.${INVOICE_QUERY}];
          };
        `,
      ),
      accept(
        "use the next signal when both databases list the entity",
        dedent`
          export const run = (billingEntries: Repository<AuditEntry>) => {
            return billingEntries.${INVOICE_QUERY};
          };
        `,
      ),
    ],
    invalid: [
      {
        name: "should report a table of the other database",
        options: CATALOG_FIRST,
        code: toSource(`db.getRepository(Invoice).${TEAM_QUERY};`),
        errors: toMissing(
          "team",
          'Checked against "billing": its data source lists the entity Invoice.',
        ),
      },
    ],
  });

  ruleTester.run("check-sql by the name of the variable", rules["check-sql"], {
    valid: [
      accept(
        "read a word inside a property",
        toService(
          "private readonly readOnlyBillingDb: DataSource",
          `this.readOnlyBillingDb.${INVOICE_QUERY}`,
        ),
      ),
      accept(
        "read the object that holds the data source",
        dedent`
          declare const sources: { billing: { reader: DataSource } };
          sources.billing.reader.${INVOICE_QUERY};
        `,
      ),
      accept(
        "follow a constant to the data source it comes from",
        dedent`
          const run = async () => {
            const queryRunner = billingDb.createQueryRunner();
            await queryRunner.query("SELECT id FROM invoice");
            await queryRunner.manager.${INVOICE_QUERY};
            await new Repository(AuditEntry, queryRunner.manager).${INVOICE_QUERY};
            await queryRunner.sql<{ id: number }[]>\`SELECT id FROM invoice\`;
          };
        `,
      ),
      accept(
        "follow the manager of a transaction",
        dedent`
          billingDb.transaction(async (manager) => manager.${INVOICE_QUERY});

          billingDb.manager.transaction("SERIALIZABLE", (manager) => {
            return manager.withRepository(db.getRepository(AuditEntry)).${INVOICE_QUERY};
          });
        `,
      ),
      accept(
        "follow the methods of an extended repository",
        dedent`
          export const entries = billingDb.getRepository(AuditEntry).extend({
            findInvoices() {
              return this.${INVOICE_QUERY};
            },
            copyInvoices() {
              return catalogDb.transaction(() => this.${INVOICE_QUERY});
            },
          });
        `,
      ),
      accept(
        "follow a destructured variable to the data source it comes from",
        dedent`
          declare const sources: { billing: DataSource };
          const { manager } = billingDb;
          const { manager: renamed } = billingDb;
          const { billing: { manager: nested } } = sources;
          manager.${INVOICE_QUERY};
          renamed.${INVOICE_QUERY};
          nested.${INVOICE_QUERY};

          export const run = ({ manager = billingDb.manager }: { manager?: EntityManager } = {}) => {
            return manager.${INVOICE_QUERY};
          };
        `,
      ),
      accept(
        "read the name of a destructured variable",
        dedent`
          export const run = (clients: { billingManager: EntityManager }) => {
            const { billingManager } = clients;
            return billingManager.${INVOICE_QUERY};
          };
        `,
      ),
      accept(
        "leave a variable that is assigned two databases",
        dedent`
          export const run = (isArchived: boolean) => {
            let source: DataSource;

            if (isArchived) {
              source = billingDb;
            } else {
              source = catalogDb;
            }

            return source.${TEAM_QUERY};
          };

          export const runCurrent = (isArchived: boolean) => {
            let source = billingDb;

            if (!isArchived) {
              source = catalogDb;
            }

            return source.${TEAM_QUERY};
          };

          export const runDestructured = (isArchived: boolean) => {
            let { manager } = billingDb;

            if (!isArchived) {
              manager = catalogDb.manager;
            }

            return manager.${TEAM_QUERY};
          };
        `,
      ),
      accept(
        "follow both sides of a fallback and of a ternary",
        dedent`
          export const load = async (transaction?: EntityManager) => {
            const manager = transaction ? transaction : billingDb.manager;
            await manager.${INVOICE_QUERY};
            await (transaction ?? billingDb.manager).${INVOICE_QUERY};
            await (transaction || billingDb.manager).${INVOICE_QUERY};
          };
        `,
      ),
      accept(
        "follow a property that falls back to itself",
        dedent`
          export class Service {
            private manager?: EntityManager;

            run() {
              this.manager = this.manager ?? billingDb.manager;
              return this.manager.${INVOICE_QUERY};
            }
          }
        `,
      ),
      accept(
        "leave a ternary whose sides disagree",
        `export const run = (old: boolean) => (old ? billingDb : catalogDb).${TEAM_QUERY};`,
      ),
      accept(
        "read the key that looks a data source up",
        dedent`
          declare const sources: Record<string, DataSource>;
          declare const billingSources: Map<string, DataSource[]>;
          declare const sourceMap: Map<string, DataSource>;
          declare function getDataSource(name: string): DataSource;
          declare function getRepository<T extends object>(entity: { new (): T }, name: string): Repository<T>;
          const READER = "billing-reader";
          sources["billing"].${INVOICE_QUERY};
          sourceMap.get("billing")!.${INVOICE_QUERY};
          getDataSource("billing").${INVOICE_QUERY};
          billingSources.get("reader")![0].${INVOICE_QUERY};
          getDataSource(READER).manager.${INVOICE_QUERY};
          getRepository(AuditEntry, "billing").${INVOICE_QUERY};
        `,
      ),
      accept(
        "leave an argument that isn't a string",
        dedent`
          declare function getManager(member: BillingMember): EntityManager;
          export const run = (billingMember: BillingMember) => getManager(billingMember).${TEAM_QUERY};
        `,
      ),
      accept(
        "use the first connection when it names two databases",
        `export const run = (catalogOrBillingDb: DataSource) => catalogOrBillingDb.${TEAM_QUERY};`,
      ),
      accept(
        "leave a word that only starts with the name",
        `export const run = (billings: DataSource) => billings.${TEAM_QUERY};`,
      ),
      {
        name: "should prefer the name that matches more words",
        options: [
          {
            connections: [
              toConnection("catalog", { names: ["billing"] }),
              toConnection("billing", { names: ["billing-archive"] }),
            ],
          },
        ],
        code: toSource(dedent`
          declare const billingArchiveDb: DataSource;
          billingArchiveDb.${INVOICE_QUERY};
          billingDb.${TEAM_QUERY};
        `),
      },
      {
        name: "should tell apart names that differ by a number",
        options: [
          {
            connections: [
              toConnection("catalog", { names: ["shard1"] }),
              toConnection("billing", { names: ["shard2"] }),
            ],
          },
        ],
        code: toSource(dedent`
          declare const shard2Db: DataSource;
          shard2Db.${INVOICE_QUERY};
        `),
      },
    ],
    invalid: [
      {
        name: "should report a table of the other database",
        options: CATALOG_FIRST,
        code: toSource(`billingDb.${TEAM_QUERY};`),
        errors: toMissing("team", 'Checked against "billing": the query runs on billingDb.'),
      },
    ],
  });

  ruleTester.run("check-sql by the only database injected into the class", rules["check-sql"], {
    valid: [
      accept(
        "use it for a getter, a method and the parameter of a method",
        dedent`
          export class Service {
            constructor(
              @InjectDataSource("billing") private readonly source: DataSource,
              @Inject("CATALOG_OPTIONS") readonly options: object,
            ) {}

            private get db() {
              return this.source;
            }

            private createRunner(): QueryRunner {
              return this.source.createQueryRunner();
            }

            private load(transaction: EntityManager) {
              return transaction.${INVOICE_QUERY};
            }

            async run() {
              await this.db.${INVOICE_QUERY};
              await this.createRunner().manager.${INVOICE_QUERY};
              await this.source.transaction((transaction) => this.load(transaction));
            }
          }
        `,
      ),
      accept(
        "follow the data source that is passed to a function",
        dedent`
          const openManager = (source: DataSource) => source.manager;

          export class Service {
            constructor(@InjectDataSource("billing") private readonly source: DataSource) {}

            run() {
              const manager = openManager(this.source);
              return manager.${INVOICE_QUERY};
            }
          }
        `,
      ),
      accept(
        "use it for the property of a base class",
        dedent`
          abstract class BaseService {
            constructor(protected readonly db: DataSource) {}
          }

          export class Service extends BaseService {
            constructor(@InjectRepository(Invoice) invoices: Repository<Invoice>) {
              super(invoices.manager.connection);
            }

            run = () => this.db.${INVOICE_QUERY};
          }
        `,
      ),
      accept(
        "put the name of the variable before it",
        dedent`
          export class Service {
            constructor(@InjectDataSource("billing") private readonly source: DataSource) {}

            run = (catalogManager: EntityManager) => catalogManager.${TEAM_QUERY};
          }
        `,
      ),
      accept(
        "leave a class with two databases, or with one that no connection names",
        dedent`
          export class Service {
            constructor(
              @InjectDataSource("billing") private readonly first: DataSource,
              @InjectDataSource("catalog") private readonly second: DataSource,
            ) {}

            run = (manager: EntityManager) => manager.${TEAM_QUERY};
          }

          export class LegacyService {
            constructor(
              @InjectDataSource("billing") private readonly first: DataSource,
              @InjectDataSource("legacy") private readonly second: DataSource,
            ) {}

            run = (manager: EntityManager) => manager.${TEAM_QUERY};
          }
        `,
      ),
      accept(
        "leave a data source from outside the class",
        dedent`
          export class Service {
            constructor(@InjectDataSource("billing") private readonly source: DataSource) {}

            run = () => db.${TEAM_QUERY};

            runAlias() {
              const alias = db;
              return alias.${TEAM_QUERY};
            }
          }
        `,
      ),
    ],
    invalid: [
      {
        name: "should report a table of the other database",
        options: CATALOG_FIRST,
        code: toSource(dedent`
          export class Service {
            @InjectDataSource("billing") private readonly source!: DataSource;

            run = (manager: EntityManager) => manager.${TEAM_QUERY};
          }
        `),
        errors: toMissing(
          "team",
          'Checked against "billing": it is the only database injected into this class.',
        ),
      },
    ],
  });

  ruleTester.run("check-sql by the order of the connections", rules["check-sql"], {
    valid: [
      {
        name: "should use billing when it is first",
        options: [{ connections: [billing, catalog] }],
        code: toSource(`db.${INVOICE_QUERY};`),
      },
      {
        name: "should still go by the entity when no connection has names",
        options: [{ connections: [toConnection("catalog"), toConnection("billing")] }],
        code: toSource(`db.getRepository(Invoice).${INVOICE_QUERY};`),
      },
    ],
    invalid: [
      {
        name: "should count the connections in the error when they have no names",
        options: [{ connections: [toConnection("catalog"), toConnection("billing")] }],
        code: toSource(`billingDb.${INVOICE_QUERY};`),
        errors: toMissing(
          "invoice",
          'Checked against "connection 1": it is the first connection, and nothing here names another.',
        ),
      },
      {
        name: "should report a table of the other database",
        options: CATALOG_FIRST,
        code: toSource(`db.${INVOICE_QUERY};`),
        errors: toMissing(
          "invoice",
          'Checked against "catalog": it is the first connection, and nothing here names another.',
        ),
      },
      {
        name: "should add nothing to the error of the only connection",
        options: [{ connections: catalog }],
        code: toSource(`billingDb.${INVOICE_QUERY};`),
        errors: [
          { messageId: "invalidQuery", data: { error: 'relation "invoice" does not exist' } },
        ],
      },
    ],
  });

  ruleTester.run("check-sql on a tag of the project", rules["check-sql"], {
    valid: [
      accept(
        "use the database of the call that runs the tag",
        dedent`
          billingDb.query(...sql\`SELECT id FROM invoice\`);
          catalogDb.query(...sql\`SELECT id FROM team\`);
          db.getRepository(Invoice).query(...sql\`SELECT id FROM invoice\`);
        `,
      ),
      accept(
        "use the only database injected into the class whose method runs the tag",
        dedent`
          class Runner {
            constructor(@InjectDataSource("billing") private readonly source: DataSource) {}
            async query(text: string, values: unknown[]) {}
          }

          class SyncRunner {
            constructor(
              @InjectDataSource("billing") private readonly from: DataSource,
              @InjectDataSource("catalog") private readonly to: DataSource,
            ) {}
            async query(text: string, values: unknown[]) {}
          }

          export const run = (runner: Runner) => runner.query(...sql\`SELECT id FROM invoice\`);
          export const sync = (runner: SyncRunner) => runner.query(...sql\`SELECT id FROM team\`);
        `,
      ),
      accept(
        "use the first connection when nothing runs the tag",
        "export const [text] = sql`SELECT id FROM team`;",
      ),
      {
        name: "should leave the connections without the plugin as they are",
        options: [
          {
            connections: [
              {
                databaseUrl: provisioner.buildDatabaseUrl(databaseNames.catalog),
                targets: [{ tag: "catalogSql", skipTypeAnnotations: true }],
              },
              billing,
              catalog,
            ],
          },
        ],
        code: toSource(dedent`
          declare const catalogSql: typeof sql;
          billingDb.query(...catalogSql\`SELECT id FROM team\`);
          catalogDb.query(...sql\`SELECT id FROM team\`);
          db.${INVOICE_QUERY};
        `),
      },
    ],
    invalid: [
      {
        name: "should report a table of the other database",
        options: CATALOG_FIRST,
        code: toSource("billingDb.query(...sql`SELECT id FROM team`);"),
        errors: toMissing("team", 'Checked against "billing": the query runs on billingDb.'),
      },
      {
        name: "should use the only database whose targets list the tag",
        options: [
          { connections: [toConnection("catalog", { names: ["catalog"], targets: [] }), billing] },
        ],
        code: toSource("export const [text] = sql`SELECT id FROM team`;"),
        errors: [{ messageId: "invalidQuery" }],
      },
    ],
  });
});

describe("a data source file that doesn't run", () => {
  const broken = {
    ...catalog,
    databaseName: databaseNames.broken,
    plugins: [
      { package: PLUGIN_PACKAGE, config: { dataSource: "src/missing.ts", names: ["catalog"] } },
    ],
  };

  ruleTester.run("check-sql", rules["check-sql"], {
    valid: [
      {
        name: "should not stop a query that names its database",
        options: [{ connections: [broken, billing] }],
        code: toSource(
          toService(
            '@InjectRepository(Invoice, "billing") private readonly invoices: Repository<Invoice>',
            `this.invoices.${INVOICE_QUERY}`,
          ),
        ),
      },
      {
        name: "should not stop a query that isn't TypeORM's",
        options: [{ connections: [broken, billing] }],
        code: toSource(dedent`
          class Report {}
          declare const client: { create(): Report; query(text: string): void };
          client.query("SELECT id FROM report");
        `),
      },
      {
        name: "should not stop a query whose entity another data source lists",
        options: [{ connections: [broken, billing] }],
        code: toSource(`db.getRepository(Invoice).${INVOICE_QUERY};`),
      },
    ],
    invalid: [
      {
        name: "should be reported when no other data source lists the entity",
        options: [{ connections: [billing, broken] }],
        code: toSource(`db.getRepository(Team).${TEAM_QUERY};`),
        errors: [{ messageId: "error" }],
      },
    ],
  });
});

function toPlugin(database: Database, names?: string[]) {
  const dataSource = `test/ts-fixture/${database}/data-source.ts`;
  return { package: PLUGIN_PACKAGE, config: { dataSource, names } };
}

function toConnection(database: Database, options?: ConnectionOptions) {
  return {
    connectionUrl: provisioner.serverUrl,
    databaseName: databaseNames[database],
    plugins: [toPlugin(database, options?.names)],
    targets: options?.targets,
  };
}

function toSource(code: string) {
  return dedent`
    import { Inject } from "@nestjs/common";
    import {
      getDataSourceToken,
      getRepositoryToken,
      InjectDataSource,
      InjectEntityManager,
      InjectRepository,
    } from "@nestjs/typeorm";
    import { DataSource, EntityManager, QueryRunner, Repository } from "typeorm";
    import { AuditEntry } from "./audit-entry.entity";
    import { Invoice } from "./billing/invoice.entity";
    import { Member as BillingMember } from "./billing/member.entity";
    import { Member } from "./catalog/member.entity";
    import { Team } from "./catalog/team.entity";

    declare const db: DataSource;
    declare const catalogDb: DataSource;
    declare const billingDb: DataSource;
    declare function sql(text: TemplateStringsArray, ...values: unknown[]): [string, unknown[]];

    ${code}
  `;
}

function toService(parameter: string, query: string) {
  return dedent`
    export class Service {
      constructor(${parameter}) {}

      run() {
        return ${query};
      }
    }
  `;
}

function toMissing(table: string, note: string) {
  const error = `relation "${table}" does not exist\n${note}`;
  return [{ messageId: "invalidQuery" as const, data: { error } }];
}
