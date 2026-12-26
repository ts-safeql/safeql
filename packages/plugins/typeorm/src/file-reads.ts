import fs from "fs";
import { syncBuiltinESMExports } from "module";
import path from "path";
import { fileURLToPath } from "url";

type Read = (...args: never[]) => unknown;

export class FileReads {
  private readonly files = new Set<string>();
  private readonly ignored = new Set<string>();

  constructor() {
    Object.assign(fs, {
      readFile: this.record(fs.readFile),
      readFileSync: this.record(fs.readFileSync),
    });

    Object.assign(fs.promises, { readFile: this.record(fs.promises.readFile) });
    Object.assign(process, { loadEnvFile: this.record(process.loadEnvFile, ".env") });
    syncBuiltinESMExports();
  }

  ignore(file: string) {
    this.ignored.add(file);
  }

  listFiles(): string[] {
    return [...this.files].filter((file) => {
      const isPackage =
        /[\\/]node_modules[\\/]/.test(file) || path.basename(file) === "package.json";

      return !isPackage && !this.ignored.has(file);
    });
  }

  private record(read: Read, defaultFile?: string) {
    const { files } = this;

    return function (this: unknown, ...args: unknown[]) {
      const [file = defaultFile] = args;

      if (typeof file === "string" || file instanceof URL) {
        files.add(path.resolve(file instanceof URL ? fileURLToPath(file) : file));
      }

      return Reflect.apply(read, this, args);
    };
  }
}
