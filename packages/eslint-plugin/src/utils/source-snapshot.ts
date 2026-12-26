import type { DatabaseBuilder, EntityClass } from "@ts-safeql/plugin-utils";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

type SourceSnapshotParams = Readonly<{
  builder: DatabaseBuilder;
  sources: unknown;
  startedAt: number;
}>;

export class SourceSnapshot {
  readonly sources: unknown;
  private readonly builder: DatabaseBuilder;
  private readonly state: string;
  private readonly isEditedDuringBuild: boolean;

  constructor({ builder, sources, startedAt }: SourceSnapshotParams) {
    this.builder = builder;
    this.sources = sources;
    this.state = this.readState();

    this.isEditedDuringBuild = this.listFiles().some((file) => {
      return findFileOrFolder(file).ctimeMs > startedAt;
    });
  }

  static async create(builder: DatabaseBuilder, read: () => Promise<unknown>) {
    const startedAt = Date.now();
    return new SourceSnapshot({ builder, sources: await read(), startedAt });
  }

  hasChanged(): boolean {
    return this.isEditedDuringBuild || this.state !== this.readState();
  }

  hashFiles(): string {
    const contents = this.listFiles().map((file) => [file, readText(file)]);
    return crypto.createHash("sha256").update(JSON.stringify(contents)).digest("hex");
  }

  hasEntity(entity: EntityClass): boolean {
    return this.builder.hasEntity?.(this.sources, entity) ?? false;
  }

  private listFiles(): readonly string[] {
    return this.builder.listFiles(this.sources);
  }

  private readState(): string {
    const states = this.listFiles().map((file) => {
      return [file, fs.statSync(file, { throwIfNoEntry: false })?.ctimeMs];
    });

    return JSON.stringify(states);
  }
}

function findFileOrFolder(file: string): fs.Stats {
  return fs.statSync(file, { throwIfNoEntry: false }) ?? findFileOrFolder(path.dirname(file));
}

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}
