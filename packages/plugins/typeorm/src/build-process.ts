import type { EntityClass } from "@ts-safeql/plugin-utils";
import { fork } from "child_process";
import path from "path";
import { fileURLToPath } from "url";
import { buildDataSourceError } from "./errors";
import { findPackageFolder, findRealPath, listSourceFiles } from "./project-files";

export type BuildConfig = Readonly<{
  dataSource?: string;
  migrations?: readonly string[];
  schema?: string;
  metadataTableName?: string;
  migrationsTableName?: string;
}>;

export type BuildJob = Readonly<{
  config: BuildConfig;
  matchedFiles: readonly string[];
  databaseUrl?: string;
}>;

export type BuildSources = Readonly<{
  files: readonly string[];
  patterns: readonly string[];
  entityNames: readonly string[];
}>;

export type BuildAnswer = Readonly<
  { sources: BuildSources } | { error: string; failedSources?: BuildSources }
>;

type DatabaseBuildProcessParams = { config: BuildConfig; projectDir: string };

export class DatabaseBuildProcess {
  private readonly config: BuildConfig;
  private readonly folder: string;

  constructor({ config, projectDir }: DatabaseBuildProcessParams) {
    const { dataSource } = config;

    this.config = config;
    this.folder = dataSource ? findPackageFolder(path.dirname(dataSource)) : projectDir;
  }

  async readSources(): Promise<BuildSources> {
    return await this.run({ config: this.config, matchedFiles: [] });
  }

  async build(databaseUrl: string): Promise<BuildSources> {
    const { config } = this;
    const { patterns } = await this.readSources();
    const matchedFiles = [...new Set(patterns.flatMap(listSourceFiles))];
    return await this.run({ config, matchedFiles, databaseUrl });
  }

  private async run(job: BuildJob): Promise<BuildSources> {
    const answer = await this.waitForAnswer(job);

    if ("error" in answer) {
      throw Object.assign(new Error(answer.error), { sources: answer.failedSources });
    }

    return answer.sources;
  }

  private waitForAnswer(job: BuildJob): Promise<BuildAnswer> {
    const errorOutput: string[] = [];

    const child = fork(BUILD_FILE, {
      cwd: this.folder,
      execArgv: [],
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    });

    child.stderr?.setEncoding("utf8").on("data", (text: string) => errorOutput.push(text));

    return new Promise((resolve, reject) => {
      child.once("error", reject);

      child.once("close", (code) => {
        const reason = errorOutput.join("").trim() || `the process ended with exit code ${code}`;
        reject(this.buildExitError(reason));
      });

      child.once("message", (answer: BuildAnswer) => {
        child.disconnect();
        resolve(answer);
      });

      child.send(job);
    });
  }

  private buildExitError(reason: string): Error {
    const { dataSource } = this.config;

    return dataSource === undefined
      ? new Error(`SafeQL couldn't run your migration files: ${reason}`)
      : buildDataSourceError({ file: dataSource, reason });
  }
}

export function listFiles({ files, patterns }: BuildSources): string[] {
  return [...files, ...patterns.flatMap(listSourceFiles)];
}

export function hasEntity(sources: BuildSources, { name, file }: EntityClass): boolean {
  const { files, patterns, entityNames } = sources;
  const realFile = findRealPath(file);
  const isListed = entityNames.includes(name) && files.includes(realFile);
  return isListed || patterns.flatMap(listSourceFiles).includes(realFile);
}

const BUILD_FILE = fileURLToPath(new URL("../dist/build-database.mjs", import.meta.url));
