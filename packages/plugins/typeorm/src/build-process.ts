import { fork } from "child_process";
import { fileURLToPath } from "url";
import { listSourceFiles } from "./project-files";

export type BuildConfig = Readonly<{ migrations?: readonly string[] }>;

export type BuildJob = Readonly<{
  config: BuildConfig;
  matchedFiles: readonly string[];
  databaseUrl: string;
}>;

export type BuildAnswer = Readonly<{ error?: string }>;

type DatabaseBuildProcessParams = { config: BuildConfig; projectDir: string };

export class DatabaseBuildProcess {
  private readonly config: BuildConfig;
  private readonly folder: string;

  constructor({ config, projectDir }: DatabaseBuildProcessParams) {
    this.config = config;
    this.folder = projectDir;
  }

  async build(databaseUrl: string): Promise<void> {
    const { config } = this;
    const matchedFiles = [...new Set((config.migrations ?? []).flatMap(listSourceFiles))];
    const answer = await this.waitForAnswer({ config, matchedFiles, databaseUrl });

    if (answer.error !== undefined) {
      throw new Error(answer.error);
    }
  }

  private waitForAnswer(job: BuildJob): Promise<BuildAnswer> {
    const child = fork(BUILD_FILE, {
      cwd: this.folder,
      execArgv: [],
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });

    return new Promise((resolve, reject) => {
      child.once("error", reject);

      child.once("close", (code) => {
        reject(
          new Error(
            `SafeQL couldn't run your migration files: the process ended with exit code ${code}`,
          ),
        );
      });

      child.once("message", (answer: BuildAnswer) => {
        child.disconnect();
        resolve(answer);
      });

      child.send(job);
    });
  }
}

const BUILD_FILE = fileURLToPath(new URL("../dist/build-database.mjs", import.meta.url));
