import { describe, it, expect } from "vitest";
import plugin from "../src/index";

describe("auth-aws plugin", () => {
  it("should include every config field in the cache key", () => {
    // ARRANGE
    const instance = plugin.factory({
      databaseHost: "my-db.cluster-abc.us-east-1.rds.amazonaws.com",
      databaseUser: "admin",
      databaseName: "mydb",
      awsRegion: "us-east-1",
      databasePort: 5433,
      awsProfile: "staging",
    });

    // ACT
    const key = instance.createConnection?.cacheKey;

    // ASSERT
    expect(key).toContain("my-db.cluster-abc.us-east-1.rds.amazonaws.com");
    expect(key).toContain("5433");
    expect(key).toContain("admin");
    expect(key).toContain("mydb");
    expect(key).toContain("us-east-1");
    expect(key).toContain("staging");
  });
});
