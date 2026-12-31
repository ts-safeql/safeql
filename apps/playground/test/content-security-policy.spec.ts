import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { build, createServer, preview, type InlineConfig } from "vite";
import { describe, expect, it, onTestFinished } from "vitest";

const config: InlineConfig = {
  root: path.resolve(import.meta.dirname, ".."),
  logLevel: "error",
};

describe("content security policy", { timeout: 60_000 }, () => {
  it.each([
    ["in development", startDevelopment],
    ["once built", startBuilt],
  ])("should keep the page and its worker to their own site %s", async (_, start) => {
    // Arrange
    const page = await start();

    // Act
    const html = await fetch(page);
    const script = await fetch(
      findUrl(await html.text(), /src="([^"]*(?:main|index)[^"]*)"/, page),
    );
    const worker = await fetch(
      findUrl(await script.text(), /["'`](\/[^"'`]*\.worker[^"'`]*)/, page),
    );

    // Assert
    expect(worker.headers.get("content-type")).toContain("javascript");
    for (const response of [html, worker]) {
      const policy = response.headers.get("content-security-policy");
      expect(policy?.split("; ")).toEqual([
        "default-src 'self'",
        "script-src 'self' 'unsafe-eval'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "base-uri 'none'",
        "form-action 'none'",
      ]);
    }
  });
});

async function startDevelopment(): Promise<string> {
  const server = await createServer(config);
  onTestFinished(() => server.close());
  await server.listen();
  return server.resolvedUrls!.local[0];
}

async function startBuilt(): Promise<string> {
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), "safeql-playground-"));
  onTestFinished(() => fs.rm(outDir, { recursive: true }));
  await build({ ...config, build: { outDir } });
  const server = await preview({ ...config, build: { outDir } });
  onTestFinished(() => server.close());
  return server.resolvedUrls!.local[0];
}

function findUrl(text: string, pattern: RegExp, page: string): URL {
  return new URL(text.match(pattern)![1], page);
}
