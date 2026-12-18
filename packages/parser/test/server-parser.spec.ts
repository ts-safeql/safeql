import { afterEach, describe, expect, it, vi } from "vitest";
import { ServerParser } from "./server-parser";

const CLOSED_PORT_URL = "postgres://postgres:secret-password@127.0.0.1:1/postgres";

describe("ServerParser.connect", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("should reject a URL that asks for TLS before connecting", async () => {
    // ARRANGE
    const urls = [
      "sslmode=require",
      "sslmode=verify-full",
      "ssl=true",
      "sslrootcert=system",
      "sslmode=disable&sslmode=require",
    ].map((setting) => `${CLOSED_PORT_URL}?${setting}`);

    // ACT
    const errors = await Promise.all(urls.map(readConnectError));

    // ASSERT
    expect(errors).toEqual([
      expect.stringContaining("asks for TLS (require)"),
      expect.stringContaining("asks for TLS (verify-full)"),
      expect.stringContaining("asks for TLS (true)"),
      expect.stringContaining("asks for TLS (verify-full)"),
      expect.stringContaining("asks for TLS (require)"),
    ]);
  });

  it("should reject TLS that PGSSL asks for when the URL does not set it", async () => {
    // ARRANGE
    vi.stubEnv("PGSSL", "require");

    // ACT
    const error = await readConnectError(CLOSED_PORT_URL);

    // ASSERT
    expect(error).toContain("asks for TLS (require)");
  });

  it("should keep the password out of its errors", async () => {
    // ARRANGE
    const urls = [`${CLOSED_PORT_URL}?sslmode=require`, CLOSED_PORT_URL];

    // ACT
    const errors = await Promise.all(urls.map(readConnectError));

    const leaked = errors.filter((error) => error.includes("secret-password"));

    // ASSERT
    expect(leaked).toEqual([]);
  });

  it("should try to connect when the URL turns TLS off", async () => {
    // ARRANGE
    const url = `${CLOSED_PORT_URL}?sslmode=disable`;

    // ACT
    const error = await readConnectError(url);

    // ASSERT
    expect(error).toContain("ECONNREFUSED");
  });

  it("should connect to the port PGPORT sets when the URL has none", async () => {
    // ARRANGE
    vi.stubEnv("PGPORT", "1");

    // ACT
    const error = await readConnectError("postgres://postgres:secret-password@127.0.0.1/postgres");

    // ASSERT
    expect(error).toContain("ECONNREFUSED 127.0.0.1:1");
  });

  it("should stop waiting for a server that does not answer after connect_timeout", async () => {
    // ARRANGE
    const url = "postgres://postgres:secret-password@10.255.255.1:5432/postgres?connect_timeout=1";

    // ACT
    const error = await readConnectError(url);

    // ASSERT
    expect(error).toContain("10.255.255.1:5432 did not answer in 1s");
  }, 5_000);
});

async function readConnectError(url: string): Promise<string> {
  try {
    await ServerParser.connect(url);
    return "connected";
  } catch (error) {
    return String(error);
  }
}
