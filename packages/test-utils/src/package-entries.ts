import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

type ExportTarget = string | { types: string; default: string };

interface PackageManifest {
  main?: string;
  types?: string;
  exports: Record<string, ExportTarget>;
  engines?: { node: string };
}

export interface EsmPackageShape {
  main?: string;
  types?: string;
  exports: Record<string, ExportTarget>;
  engines?: { node: string };
  requiredKeys: Record<string, string[]>;
}

export const SUPPORTED_NODE_RANGE = ">=22.12.0";

export function describeEsmPackage(packageDir: string): EsmPackageShape {
  const manifest: PackageManifest = JSON.parse(
    fs.readFileSync(path.join(packageDir, "package.json"), "utf8"),
  );

  return {
    main: manifest.main,
    types: manifest.types,
    exports: manifest.exports,
    engines: manifest.engines,
    requiredKeys: listRequiredKeys(packageDir, manifest.exports),
  };
}

function listRequiredKeys(
  packageDir: string,
  exports: Record<string, ExportTarget>,
): Record<string, string[]> {
  const files = Object.fromEntries(
    Object.entries(exports).map(([key, target]) => {
      return [key, path.join(packageDir, typeof target === "string" ? target : target.default)];
    }),
  );

  const script = `
    const files = ${JSON.stringify(files)};
    const keys = Object.entries(files).map(([key, file]) => [key, Object.keys(require(file)).sort()]);
    process.stdout.write(JSON.stringify(Object.fromEntries(keys)));
    process.exit(0);
  `;

  const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "safeql-require-"));
  const scriptPath = path.join(scriptDir, "require-entries.cjs");
  fs.writeFileSync(scriptPath, script);

  try {
    return JSON.parse(
      execFileSync(process.execPath, [scriptPath], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }),
    );
  } finally {
    fs.rmSync(scriptDir, { recursive: true, force: true });
  }
}
