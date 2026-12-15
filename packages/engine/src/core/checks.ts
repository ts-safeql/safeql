import { type StoredColumn, type CatalogSnapshotAccessor } from "./catalog";
import type { DescribedColumn, EngineOptions } from "./types";
import type { Parser } from "./engine";
import type { SqlType } from "../render/render";

interface CheckedTypeResolverOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly options: EngineOptions;
  readonly parser: Parser;
}

export class CheckedTypeResolver {
  private readonly catalog: CatalogSnapshotAccessor;
  private readonly options: EngineOptions;
  private readonly parser: Parser;

  constructor({ catalog, options, parser }: CheckedTypeResolverOptions) {
    this.catalog = catalog;
    this.options = options;
    this.parser = parser;
  }

  resolve(described: DescribedColumn, stored: StoredColumn | null): SqlType {
    const { catalog, options } = this;

    const type = catalog.resolveDescribedType({
      describedOid: described.typeOid,
      stored,
      policy: options.arrayElements,
    });

    return type;
  }
}
