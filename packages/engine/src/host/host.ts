import postgres, { type Sql } from "postgres";
import type { HostReply, HostRequest, HostReplies } from "../core/types";
import type { DatabaseError } from "../core/diagnostics";
import type { CatalogSnapshot } from "../core/catalog";
import { readCatalogChecksum, readCatalogWithChecksum, type LoadedCatalog } from "./snapshot";

export const DEFAULT_POOL_SIZE = 10;

const LINT_STATEMENT_TIMEOUT = { statement_timeout: "5min" };
const MAX_REPLIES = 5000;

export interface PostgresDatabaseHostOptions {
  readonly key: string;
  readonly sql: Sql;
  readonly checkUnions: boolean;
  readonly checkCatalogChanges?: boolean;
}

export class PostgresDatabaseHost {
  readonly key: string;
  private readonly sql: Sql;
  private readonly checkUnions: boolean;
  private readonly checkCatalogChanges: boolean;
  private catalog: Promise<LoadedCatalog> | null = null;
  private replies = new Map<string, HostReply>();

  constructor(options: PostgresDatabaseHostOptions) {
    if (options.sql.options.prepare) {
      throw new Error(
        "The describe pool needs a connection created with `prepare: false`; otherwise every describe leaves a named statement on the server",
      );
    }

    Object.assign(options.sql.options.connection, LINT_STATEMENT_TIMEOUT);

    this.key = options.key;
    this.sql = options.sql;
    this.checkUnions = options.checkUnions;
    this.checkCatalogChanges = options.checkCatalogChanges ?? true;
  }

  async getSnapshot(): Promise<CatalogSnapshot> {
    const { snapshot } = await this.loadCurrentCatalog();
    return snapshot;
  }

  async resolveRequests(requests: readonly HostRequest[]): Promise<HostReplies> {
    const session = this.replies;
    const remembered = new Map(requests.map(({ id }) => [id, session.get(id)] as const));
    const missing = requests.filter(({ id }) => remembered.get(id) === undefined);
    const described = await this.describeRequests(missing);

    const replied = requests.map(
      ({ id }) => [id, remembered.get(id) ?? described.get(id)] as const,
    );

    const replies = new Map(replied.flatMap(([id, reply]) => (reply ? [[id, reply]] : [])));

    this.recordReplies(session, replies);
    return replies;
  }

  close(): Promise<void> {
    return this.sql.end();
  }

  private async loadCurrentCatalog(): Promise<LoadedCatalog> {
    const { catalog } = this;

    if (catalog === null) {
      return this.loadCatalog();
    }

    if (!this.checkCatalogChanges) {
      return catalog;
    }

    const changed = await this.hasCatalogChanged(catalog);
    return changed ? this.loadCatalog() : catalog;
  }

  private loadCatalog(): Promise<LoadedCatalog> {
    this.replies = new Map();
    this.catalog = this.readCatalog();
    return this.catalog;
  }

  private async hasCatalogChanged(catalog: Promise<LoadedCatalog>): Promise<boolean> {
    const [checksum, loaded] = await Promise.all([readCatalogChecksum(this.sql), catalog]);
    return checksum !== loaded.checksum;
  }

  private async readCatalog(): Promise<LoadedCatalog> {
    const options = { checkUnions: this.checkUnions };

    try {
      return await readCatalogWithChecksum(this.sql, options);
    } catch (error) {
      this.catalog = null;
      throw error;
    }
  }

  private recordReplies(session: Map<string, HostReply>, replies: HostReplies): void {
    for (const [id, reply] of replies) {
      session.delete(id);

      if (reply.kind === "described" || !reply.isTransient) {
        session.set(id, reply);
      }
    }

    for (const oldest of session.keys()) {
      if (session.size <= MAX_REPLIES) {
        break;
      }

      session.delete(oldest);
    }
  }

  private async describeRequests(requests: readonly HostRequest[]): Promise<HostReplies> {
    const texts = [...new Set(requests.map((request) => request.sql))];
    const described = await this.describeTexts(texts);

    return new Map(requests.map(({ id, sql }) => [id, described[texts.indexOf(sql)]]));
  }

  private describeTexts(texts: readonly string[]): Promise<HostReply[]> {
    return Promise.all(
      texts.map(async (text): Promise<HostReply> => {
        try {
          const statement = await this.sql.unsafe(text).describe();

          const columns = statement.columns.map((column) => ({
            name: column.name,
            typeOid: column.type,
            tableOid: column.table,
            columnNumber: column.number,
          }));

          return {
            kind: "described",
            params: statement.types,
            columns: columns.length === 0 ? null : columns,
          };
        } catch (error) {
          if (error instanceof postgres.PostgresError && !isServerStateError(error)) {
            const reply = { kind: "error", error: toDatabaseError(error) } as const;

            return hasCodePrefix(error, TRANSIENT_CODE_PREFIXES)
              ? { ...reply, isTransient: true }
              : reply;
          }

          throw error;
        }
      }),
    );
  }
}

const TRANSIENT_CODE_PREFIXES = ["40", "55P03", "57014"];
const SERVER_STATE_CODE_PREFIXES = ["08", "53", "57", "58"];

function isServerStateError(error: postgres.PostgresError): boolean {
  return (
    hasCodePrefix(error, SERVER_STATE_CODE_PREFIXES) &&
    !hasCodePrefix(error, TRANSIENT_CODE_PREFIXES)
  );
}

function hasCodePrefix(error: postgres.PostgresError, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => error.code.startsWith(prefix));
}

type ServerError = Readonly<{ message: string; code?: string; position?: string; hint?: string }>;

function toDatabaseError(error: ServerError): DatabaseError {
  const position = Number(error.position);

  return {
    message: error.message,
    code: error.code ?? null,
    position: Number.isInteger(position) && position > 0 ? position : null,
    hint: error.hint ?? null,
  };
}

export interface ConnectDatabaseHostOptions {
  readonly databaseUrl: string;
  readonly checkUnions: boolean;
  readonly poolSize?: number;
}

export function connectDatabaseHost(options: ConnectDatabaseHostOptions): PostgresDatabaseHost {
  const { databaseUrl, checkUnions } = options;

  const sql = postgres(databaseUrl, {
    max: options.poolSize ?? DEFAULT_POOL_SIZE,
    prepare: false,
    fetch_types: false,
    onnotice: () => {},
  });

  return new PostgresDatabaseHost({ key: databaseUrl, sql, checkUnions });
}
