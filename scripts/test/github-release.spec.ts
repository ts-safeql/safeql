import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { FakeState } from "./fake-cli";

const script = fileURLToPath(new URL("../github-release.ts", import.meta.url));
const fakeCli = fileURLToPath(new URL("fake-cli.ts", import.meta.url));

const gitEnv = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

type Changelogs = { core: string[]; plugin: string[] };

type PackageFiles = { dir: string; name: string; version: string; changes: string[] };

const ordinaryChangelogs: Changelogs = {
  core: ["### Patch Changes", "", "- 1a2b3c4: Fix the core."],
  plugin: ["### Patch Changes", "", "- 5d6e7f8: Fix the plugin."],
};

class ReleaseRepository {
  readonly dir = mkdtempSync(path.join(os.tmpdir(), "github-release-repo-"));
  readonly toolsDir = mkdtempSync(path.join(os.tmpdir(), "github-release-tools-"));
  readonly stateFile = path.join(this.toolsDir, "state.json");

  constructor() {
    this.runGit(["init", "--quiet", "--initial-branch=main"]);

    this.write(
      ".changeset/config.json",
      JSON.stringify({ fixed: [["@scope/core", "@scope/plugin"]] }),
    );

    this.writePackage({ dir: "packages/core", name: "@scope/core", version: "5.0.0", changes: [] });

    this.writePackage({
      dir: "packages/plugins/plugin",
      name: "@scope/plugin",
      version: "0.1.0",
      changes: [],
    });

    this.createCommit("chore: start");
    this.writeState({ npm: {}, tags: {}, tagObjects: {}, releases: {}, requests: [] });

    for (const tool of ["gh", "npm"]) {
      const file = path.join(this.toolsDir, "bin", tool);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${fakeCli}" ${tool} "$@"\n`);
      chmodSync(file, 0o755);
    }
  }

  setVersion(version: string, changelogs: Changelogs): string {
    this.writePackage({
      dir: "packages/core",
      name: "@scope/core",
      version,
      changes: changelogs.core,
    });

    this.writePackage({
      dir: "packages/plugins/plugin",
      name: "@scope/plugin",
      version,
      changes: changelogs.plugin,
    });

    return this.createCommit("Version Packages");
  }

  addUnrelatedCommit(): string {
    this.write("README.md", "A later change.\n");
    return this.createCommit("docs: a later change");
  }

  addToNpm(version: string, names: string[]) {
    const state = this.readState();

    for (const name of names) {
      state.npm[name] = [...(state.npm[name] ?? []), version];
    }

    this.writeState(state);
  }

  addTag(tag: string, commit: string) {
    const state = this.readState();
    state.tags[tag] = commit;
    this.writeState(state);
  }

  addTagObject(target: string): string {
    const state = this.readState();
    const tagObject = `tag-object-${Object.keys(state.tagObjects).length}`;
    state.tagObjects[tagObject] = target;
    this.writeState(state);
    return tagObject;
  }

  addRelease(tag: string) {
    const state = this.readState();

    state.releases[tag] = {
      tag_name: tag,
      target_commitish: "",
      prerelease: false,
      make_latest: "true",
      body: "",
    };

    this.writeState(state);
  }

  run() {
    return this.runIn(this.dir);
  }

  runIn(cwd: string) {
    return spawnSync(process.execPath, [script], {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        ...gitEnv,
        PATH: `${path.join(this.toolsDir, "bin")}:${process.env.PATH}`,
        GITHUB_REPOSITORY: "owner/repo",
        FAKE_STATE: this.stateFile,
        NPM_WAIT_SECONDS: "0",
      },
    });
  }

  readState(): FakeState {
    return JSON.parse(readFileSync(this.stateFile, "utf8"));
  }

  createShallowClone(): string {
    const dir = mkdtempSync(path.join(os.tmpdir(), "github-release-shallow-"));
    this.runGit(["clone", "--quiet", "--depth", "1", `file://${this.dir}`, dir]);
    return dir;
  }

  private runGit(args: string[]): string {
    return execFileSync("git", args, {
      cwd: this.dir,
      encoding: "utf8",
      env: { ...process.env, ...gitEnv },
    }).trim();
  }

  private writePackage({ dir, name, version, changes }: PackageFiles) {
    this.write(`${dir}/package.json`, `${JSON.stringify({ name, version }, null, 2)}\n`);
    const entry = changes.length > 0 ? [`## ${version}`, "", ...changes, ""] : [];

    this.write(
      `${dir}/CHANGELOG.md`,
      [`# ${name}`, "", ...entry, "## 0.0.1", "", "- Start.", ""].join("\n"),
    );
  }

  private write(file: string, content: string) {
    mkdirSync(path.dirname(path.join(this.dir, file)), { recursive: true });
    writeFileSync(path.join(this.dir, file), content);
  }

  private writeState(state: FakeState) {
    writeFileSync(this.stateFile, JSON.stringify(state));
  }

  private createCommit(message: string): string {
    this.runGit(["add", "--all"]);
    this.runGit(["commit", "--quiet", "--message", message]);
    return this.runGit(["rev-parse", "HEAD"]);
  }
}

describe("github-release", () => {
  it("should tag every package and release at the commit that set the version", () => {
    // ARRANGE
    const repo = new ReleaseRepository();
    const versionCommit = repo.setVersion("6.0.0", ordinaryChangelogs);
    repo.addUnrelatedCommit();
    repo.addToNpm("6.0.0", ["@scope/core", "@scope/plugin"]);

    // ACT
    const result = repo.run();

    // ASSERT
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);

    expect(repo.readState().tags).toEqual({
      "@scope/core@6.0.0": versionCommit,
      "@scope/plugin@6.0.0": versionCommit,
      "v6.0.0": versionCommit,
    });

    expect(repo.readState().releases["v6.0.0"]).toMatchObject({
      target_commitish: versionCommit,
      prerelease: false,
      make_latest: "true",
    });
  });

  it("should split the merged changelogs into breaking changes, features and bug fixes", () => {
    // ARRANGE
    const repo = new ReleaseRepository();

    repo.setVersion("6.0.0", {
      core: [
        "### Major Changes",
        "",
        "- 1a2b3c4: Change both packages.",
        "",
        "  With a second paragraph.",
        "",
        "### Minor Changes",
        "",
        "- 2b3c4d5: Add to the core.",
        "",
        "### Patch Changes",
        "",
        "- 9f8e7d6: Fix the core.",
        "- Updated dependencies [1a2b3c4]",
        "  - @scope/plugin@6.0.0",
      ],
      plugin: [
        "### Patch Changes",
        "",
        "- 1a2b3c4: Change both packages.",
        "",
        "  With a second paragraph.",
        "",
        "- 5d6e7f8: Fix the plugin.",
      ],
    });

    repo.addToNpm("6.0.0", ["@scope/core", "@scope/plugin"]);

    // ACT
    repo.run();

    // ASSERT
    expect(repo.readState().releases["v6.0.0"].body).toBe(
      [
        "## Breaking changes",
        "",
        "### @scope/core",
        "",
        "- 1a2b3c4: Change both packages.",
        "",
        "  With a second paragraph.",
        "",
        "  Also in @scope/plugin.",
        "",
        "## Features",
        "",
        "### @scope/core",
        "",
        "- 2b3c4d5: Add to the core.",
        "",
        "## Bug fixes",
        "",
        "### @scope/core",
        "",
        "- 9f8e7d6: Fix the core.",
        "",
        "### @scope/plugin",
        "",
        "- 5d6e7f8: Fix the plugin.",
        "",
        "Published to npm: `@scope/core@6.0.0`, `@scope/plugin@6.0.0`.",
      ].join("\n"),
    );
  });

  it("should say so when no package has a user-facing change", () => {
    // ARRANGE
    const repo = new ReleaseRepository();

    repo.setVersion("6.0.1", {
      core: ["No changes in this release."],
      plugin: ["No changes in this release."],
    });

    repo.addToNpm("6.0.1", ["@scope/core", "@scope/plugin"]);

    // ACT
    repo.run();

    // ASSERT
    expect(repo.readState().releases["v6.0.1"].body).toBe(
      [
        "No user-facing changes.",
        "",
        "Published to npm: `@scope/core@6.0.1`, `@scope/plugin@6.0.1`.",
      ].join("\n"),
    );
  });

  it("should change nothing when the version is already released", () => {
    // ARRANGE
    const repo = new ReleaseRepository();
    repo.setVersion("6.0.0", ordinaryChangelogs);
    repo.addToNpm("6.0.0", ["@scope/core", "@scope/plugin"]);
    repo.run();
    const before = repo.readState();

    // ACT
    const result = repo.run();

    // ASSERT
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("v6.0.0 is already released.");

    expect(repo.readState().requests.slice(before.requests.length)).toEqual([
      "GET git/ref/tags/@scope/core@6.0.0",
      "GET git/ref/tags/@scope/plugin@6.0.0",
      "GET git/ref/tags/v6.0.0",
      "GET releases/tags/v6.0.0",
    ]);
  });

  it("should wait for every package to reach npm, then finish on a re-run", () => {
    // ARRANGE
    const repo = new ReleaseRepository();
    const versionCommit = repo.setVersion("6.0.0", ordinaryChangelogs);
    repo.addToNpm("6.0.0", ["@scope/core"]);

    // ACT
    const partial = repo.run();
    const stateAfterPartial = repo.readState();
    repo.addToNpm("6.0.0", ["@scope/plugin"]);
    const rerun = repo.run();

    // ASSERT
    expect(partial.status).toBe(1);
    expect(partial.stderr).toContain("Not on npm yet: @scope/plugin@6.0.0.");
    expect(stateAfterPartial.tags).toEqual({});
    expect(stateAfterPartial.releases).toEqual({});
    expect(rerun.status).toBe(0);
    expect(repo.readState().tags["@scope/plugin@6.0.0"]).toBe(versionCommit);
    expect(repo.readState().releases["v6.0.0"].target_commitish).toBe(versionCommit);
  });

  it("should finish a release that an earlier run left half done", () => {
    // ARRANGE
    const repo = new ReleaseRepository();
    const versionCommit = repo.setVersion("6.0.0", ordinaryChangelogs);
    repo.addToNpm("6.0.0", ["@scope/core", "@scope/plugin"]);
    repo.addTag("@scope/core@6.0.0", versionCommit);

    // ACT
    const result = repo.run();

    // ASSERT
    const posts = repo.readState().requests.filter((request) => request.startsWith("POST"));

    expect(result.status).toBe(0);

    expect(posts).toEqual(["POST git/refs", "POST git/refs", "POST releases"]);

    expect(repo.readState().tags["@scope/plugin@6.0.0"]).toBe(versionCommit);
    expect(repo.readState().releases["v6.0.0"]).toBeDefined();
  });

  it("should refuse to release when a tag already points at another commit", () => {
    // ARRANGE
    const repo = new ReleaseRepository();
    repo.setVersion("6.0.0", ordinaryChangelogs);
    const laterCommit = repo.addUnrelatedCommit();
    repo.addToNpm("6.0.0", ["@scope/core", "@scope/plugin"]);
    repo.addTag("@scope/core@6.0.0", laterCommit);

    // ACT
    const result = repo.run();

    // ASSERT
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`@scope/core@6.0.0 -> ${laterCommit}`);
    expect(repo.readState().tags).toEqual({ "@scope/core@6.0.0": laterCommit });
    expect(repo.readState().releases).toEqual({});
  });

  it("should accept an annotated tag that points at the version commit", () => {
    // ARRANGE
    const repo = new ReleaseRepository();
    const versionCommit = repo.setVersion("6.0.0", ordinaryChangelogs);
    repo.addToNpm("6.0.0", ["@scope/core", "@scope/plugin"]);
    repo.addTag("@scope/core@6.0.0", repo.addTagObject(versionCommit));

    // ACT
    const result = repo.run();

    // ASSERT
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(repo.readState().releases["v6.0.0"].target_commitish).toBe(versionCommit);
  });

  it("should follow an annotated tag of an annotated tag to its commit", () => {
    // ARRANGE
    const repo = new ReleaseRepository();
    const versionCommit = repo.setVersion("6.0.0", ordinaryChangelogs);
    repo.addToNpm("6.0.0", ["@scope/core", "@scope/plugin"]);
    repo.addTag("@scope/core@6.0.0", repo.addTagObject(repo.addTagObject(versionCommit)));

    // ACT
    const result = repo.run();

    // ASSERT
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });

  it("should refuse a released version when one of its tags points at another commit", () => {
    // ARRANGE
    const repo = new ReleaseRepository();
    repo.setVersion("6.0.0", ordinaryChangelogs);
    const laterCommit = repo.addUnrelatedCommit();
    repo.addToNpm("6.0.0", ["@scope/core", "@scope/plugin"]);
    repo.run();
    repo.addTag("@scope/core@6.0.0", laterCommit);

    // ACT
    const result = repo.run();

    // ASSERT
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`@scope/core@6.0.0 -> ${laterCommit}`);
  });

  it("should not make a release the latest when a newer version is released", () => {
    // ARRANGE
    const repo = new ReleaseRepository();
    repo.setVersion("6.0.0", ordinaryChangelogs);
    repo.addToNpm("6.0.0", ["@scope/core", "@scope/plugin"]);
    repo.addRelease("v6.0.1");

    // ACT
    repo.run();

    // ASSERT
    expect(repo.readState().releases["v6.0.0"].make_latest).toBe("false");
  });

  it("should make a release the latest when it is newer than a package release", () => {
    // ARRANGE
    const repo = new ReleaseRepository();
    repo.setVersion("6.0.0", ordinaryChangelogs);
    repo.addToNpm("6.0.0", ["@scope/core", "@scope/plugin"]);
    repo.addRelease("@scope/core@5.4.2");

    // ACT
    repo.run();

    // ASSERT
    expect(repo.readState().releases["v6.0.0"].make_latest).toBe("true");
  });

  it("should mark a prerelease without making it the latest release", () => {
    // ARRANGE
    const repo = new ReleaseRepository();
    repo.setVersion("6.0.0-next.0", ordinaryChangelogs);
    repo.addToNpm("6.0.0-next.0", ["@scope/core", "@scope/plugin"]);

    // ACT
    repo.run();

    // ASSERT
    expect(repo.readState().releases["v6.0.0-next.0"]).toMatchObject({
      prerelease: true,
      make_latest: "false",
    });
  });

  it("should skip while the fixed group is not on one version", () => {
    // ARRANGE
    const repo = new ReleaseRepository();

    // ACT
    const result = repo.run();

    // ASSERT
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("@scope/core@5.0.0, @scope/plugin@0.1.0");
    expect(repo.readState().requests).toEqual([]);
  });

  it("should stop on a shallow checkout, which hides the version commit", () => {
    // ARRANGE
    const repo = new ReleaseRepository();
    repo.setVersion("6.0.0", ordinaryChangelogs);
    repo.addUnrelatedCommit();
    repo.addToNpm("6.0.0", ["@scope/core", "@scope/plugin"]);
    const shallowDir = repo.createShallowClone();

    // ACT
    const result = repo.runIn(shallowDir);

    // ASSERT
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Set `fetch-depth: 0` on actions/checkout.");
    expect(repo.readState().tags).toEqual({});
  });
});
