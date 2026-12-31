import { type ChildProcess, fork } from "node:child_process";
import path from "node:path";

const MEMORY_LIMITS = ["--max-old-space-size=256", "--wasm-max-mem-pages=8192", "--liftoff-only"];

/**
 * Starts a process that contains what it runs. It can read the files next to it, and has no network,
 * no environment, no way to write files or start programs, and no `eval`. Its memory is limited too:
 * 256 MB for JavaScript, and 512 MB for PGlite.
 */
export function startLockedProcess(file: string): ChildProcess {
  const blockNetwork = path.join(import.meta.dirname, "block-network.mjs");

  return fork(file, {
    env: {},
    execArgv: [
      "--permission",
      `--allow-fs-read=${path.join(path.dirname(file), "*")}`,
      `--allow-fs-read=${blockNetwork}`,
      "--disallow-code-generation-from-strings",
      `--import=${blockNetwork}`,
      ...MEMORY_LIMITS,
    ],
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
}
