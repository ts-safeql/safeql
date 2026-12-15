import postgres, { type Sql } from "postgres";
import type { CatalogSnapshot } from "../core/catalog";
import { readCatalogChecksum, readCatalogWithChecksum, type LoadedCatalog } from "./snapshot";

export const DEFAULT_POOL_SIZE = 10;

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

  constructor(options: PostgresDatabaseHostOptions) {
    if (options.sql.options.prepare) {
      throw new Error(
        "The describe pool needs a connection created with `prepare: false`; otherwise every describe leaves a named statement on the server",
      );
    }

    this.key = options.key;
    this.sql = options.sql;
    this.checkUnions = options.checkUnions;
    this.checkCatalogChanges = options.checkCatalogChanges ?? true;
  }

  async getSnapshot(): Promise<CatalogSnapshot> {
    const { snapshot } = await this.loadCurrentCatalog();
    return snapshot;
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
