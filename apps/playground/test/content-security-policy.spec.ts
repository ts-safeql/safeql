import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import vercel from "../vercel.json";

const appDir = path.resolve(import.meta.dirname, "..");
const [{ source, headers }] = vercel.headers;
const served = parsePolicy(headers.find(({ key }) => key === "Content-Security-Policy")!.value);

describe("content security policy", () => {
  let outDir: string;
  let html: string;

  beforeAll(async () => {
    outDir = await fs.mkdtemp(path.join(os.tmpdir(), "safeql-playground-"));
    await promisify(execFile)("pnpm", ["exec", "vite", "build", "--outDir", outDir], {
      cwd: appDir,
      env: { ...process.env, NODE_ENV: "production", VITEST: undefined },
    });
    html = await fs.readFile(path.join(outDir, "index.html"), "utf8");
  }, 120_000);

  afterAll(() => fs.rm(outDir, { recursive: true, force: true }));

  it("should keep the checker worker off the network", async () => {
    // ACT
    const assets = await fs.readdir(path.join(outDir, "assets"));
    const worker = assets.find((file) => /^checker\.worker-.*\.js$/.test(file));

    // ASSERT
    expect(worker).toBeDefined();
    expect(`/assets/${worker}`).toMatch(new RegExp(`^${source}$`));
    expect(served).toMatchObject({ "connect-src": ["'self'"], "worker-src": ["'self'"] });
  });

  it("should allow the inline script of the built page, and no other", () => {
    // ACT
    const scripts = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)];
    const hashes = scripts.map(
      ([, body]) => `'sha256-${createHash("sha256").update(body).digest("base64")}'`,
    );

    // ASSERT
    expect(hashes).toHaveLength(1);
    expect(served["script-src"]).toEqual(["'self'", "'unsafe-eval'", ...hashes]);
  });

  it("should put the same policy in the page", () => {
    // ACT
    const [, content] = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/)!;

    // ASSERT
    expect(served).toMatchObject(parsePolicy(content.replaceAll("&#39;", "'")));
  });

  it("should only let safeql.dev frame the playground", () => {
    // ASSERT
    expect(served["frame-ancestors"]).toEqual(["https://safeql.dev", "https://www.safeql.dev"]);
    expect(served["frame-src"]).toEqual(["'none'"]);
  });

  it("should send the other protective headers", () => {
    // ACT
    const byKey = Object.fromEntries(headers.map(({ key, value }) => [key, value]));

    // ASSERT
    expect(byKey).toMatchObject({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
    });
  });
});

function parsePolicy(policy: string): Record<string, string[]> {
  return Object.fromEntries(
    policy.split("; ").map((directive) => {
      const [name, ...values] = directive.split(" ");
      return [name, values];
    }),
  );
}
