import { type ChildProcess, fork } from "node:child_process";
import path from "node:path";

const MAX_CPU_SECONDS = 20;
const MAX_MEMORY_MB = 1500;

const START_WITH_LIMITS = [
  `ulimit -t ${MAX_CPU_SECONDS}`,
  ...(process.platform === "linux" ? [`ulimit -d ${MAX_MEMORY_MB * 1024}`] : []),
  'exec "$@"',
].join(" && ");

/**
 * Starts a process for work from a stranger. Node.js keeps it from reading files other than the ones
 * next to it, writing files, starting programs and running text as code. It has no environment.
 *
 * The operating system ends it after 20 seconds of CPU time, even when nothing waits for it any
 * more. On Linux it also limits the memory of the process to 1.5 GB. macOS has no such limit. When
 * the limits can't be set, the process doesn't start.
 *
 * The operating system doesn't block the network. PGlite can't open a connection, because the build
 * leaves out the package it needs for that. The API of Node.js is blocked too, but code that runs in
 * the process could get around it.
 */
export function startLockedProcess(file: string): ChildProcess {
  const blockNetwork = path.join(import.meta.dirname, "block-network.mjs");

  const flags = [
    "--permission",
    `--allow-fs-read=${path.join(path.dirname(file), "*")}`,
    `--allow-fs-read=${blockNetwork}`,
    "--disallow-code-generation-from-strings",
    `--import=${blockNetwork}`,
    "--max-old-space-size=256",
    "--wasm-max-mem-pages=8192",
    "--liftoff-only",
  ];

  return fork(file, {
    env: {},
    execPath: "/bin/sh",
    execArgv: ["-c", START_WITH_LIMITS, "sh", process.execPath, ...flags],
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
}
