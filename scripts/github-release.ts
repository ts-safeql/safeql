import { execFileSync, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { globSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

type WorkspacePackage = { name: string; version: string; dir: string };

type ChangelogEntry = { heading: string; entry: string };

type NotesEntry = ChangelogEntry & { packageName: string; alsoIn: string[] };

type GitObject = { sha: string; type: string };

type ReleaseInput = { group: WorkspacePackage[]; tag: string; commit: string };

type Release = {
  tag_name: string;
  target_commitish: string;
  name: string;
  body: string;
  prerelease: boolean;
  make_latest: "true" | "false";
};

const RELEASE_BODY_LIMIT = 120_000;

const NOTES_SECTIONS = [
  { title: "Breaking changes", heading: "### Major Changes" },
  { title: "Features", heading: "### Minor Changes" },
  { title: "Bug fixes", heading: "### Patch Changes" },
];

const repository = readRequiredEnv("GITHUB_REPOSITORY");
const npmWaitSeconds = Number(process.env.NPM_WAIT_SECONDS ?? "120");

await syncGitHubRelease();

async function syncGitHubRelease() {
  const group = readFixedGroup();
  const [anchor] = group;
  const { version } = anchor;

  if (group.some((pkg) => pkg.version !== version)) {
    const current = group.map((pkg) => `${pkg.name}@${pkg.version}`).join(", ");
    console.log(`Skipping: the fixed group is not on one version yet (${current}).`);
    return;
  }

  const releaseTag = `v${version}`;
  const tags = [...group.map((pkg) => `${pkg.name}@${version}`), releaseTag];
  const tagCommits = new Map(tags.map((tag) => [tag, getTagCommit(tag)]));
  const hasRelease = getRelease(releaseTag) !== null;
  const versionCommit = findVersionCommit(anchor);
  assertTagsAt(tagCommits, versionCommit);

  if (hasRelease && [...tagCommits.values()].every((commit) => commit !== null)) {
    console.log(`${releaseTag} is already released.`);
    return;
  }

  await waitForNpm(group, version);

  for (const [tag, commit] of tagCommits) {
    if (commit === null) {
      createTag(tag, versionCommit);
    }
  }

  if (!hasRelease) {
    createRelease(buildRelease({ group, tag: releaseTag, commit: versionCommit }));
  }
}

function assertTagsAt(tagCommits: Map<string, string | null>, versionCommit: string) {
  const moved = [...tagCommits]
    .filter(([, commit]) => commit !== null && commit !== versionCommit)
    .map(([tag, commit]) => `${tag} -> ${commit}`);

  if (moved.length > 0) {
    stopWithError(
      `These tags point at another commit than ${versionCommit}, which set the version: ${moved.join(", ")}. Check them by hand.`,
    );
  }
}

function buildRelease({ group, tag, commit }: ReleaseInput): Release {
  const [{ version }] = group;
  const prerelease = version.includes("-");

  return {
    tag_name: tag,
    target_commitish: commit,
    name: tag,
    body: buildReleaseNotes(group, version),
    prerelease,
    make_latest: prerelease || isOlderThanLatestRelease(version) ? "false" : "true",
  };
}

function readFixedGroup(): WorkspacePackage[] {
  const config: { fixed?: string[][] } = JSON.parse(readFileSync(".changeset/config.json", "utf8"));
  const [names = []] = config.fixed ?? [];

  if (names.length === 0) {
    stopWithError("`.changeset/config.json` has no fixed group to release.");
  }

  const packages = globSync(["packages/*/package.json", "packages/plugins/*/package.json"]).map(
    (file): WorkspacePackage => {
      const json: { name: string; version: string } = JSON.parse(readFileSync(file, "utf8"));
      return { name: json.name, version: json.version, dir: path.dirname(file) };
    },
  );

  return names.map((name) => {
    return (
      packages.find((pkg) => pkg.name === name) ?? stopWithError(`${name} is not in packages/.`)
    );
  });
}

async function waitForNpm(group: WorkspacePackage[], version: string) {
  const deadline = Date.now() + npmWaitSeconds * 1000;

  for (;;) {
    const missing = group.filter((pkg) => !isOnNpm(pkg.name, version));

    if (missing.length === 0) {
      return;
    }

    if (Date.now() >= deadline) {
      stopWithError(
        `Not on npm yet: ${missing.map((pkg) => `${pkg.name}@${version}`).join(", ")}. Publish them, then re-run this workflow run so the tags land on the commit that set the version.`,
      );
    }

    await sleep(15_000);
  }
}

function isOnNpm(name: string, version: string): boolean {
  const result = spawnSync("npm", ["view", `${name}@${version}`, "version", "--json"], {
    encoding: "utf8",
  });

  if (result.status === 0) {
    return result.stdout.trim() !== "" && JSON.parse(result.stdout) === version;
  }

  if (`${result.stdout}${result.stderr}`.includes("E404")) {
    return false;
  }

  stopWithError(`npm view ${name}@${version} failed: ${result.stderr.trim()}`);
}

function findVersionCommit({ name, version, dir }: WorkspacePackage): string {
  if (runGit(["rev-parse", "--is-shallow-repository"]) === "true") {
    stopWithError("The checkout is shallow. Set `fetch-depth: 0` on actions/checkout.");
  }

  const file = path.posix.join(dir, "package.json");

  const candidates = runGit([
    "log",
    "--reverse",
    "--format=%H",
    "-S",
    `"version": "${version}"`,
    "--",
    file,
  ])
    .split("\n")
    .filter(Boolean);

  return (
    candidates.find((commit) => readVersionAt(commit, file) === version) ??
    stopWithError(`No commit in the history sets ${name} to ${version}.`)
  );
}

function readVersionAt(commit: string, file: string): string | undefined {
  const json: { version?: string } = JSON.parse(runGit(["show", `${commit}:${file}`]));
  return json.version;
}

function collectNotesEntries(group: WorkspacePackage[], version: string): NotesEntry[] {
  const shown = new Map<string, NotesEntry>();

  for (const { heading } of NOTES_SECTIONS) {
    for (const pkg of group) {
      const entries = readChangelogEntries(pkg, version).filter((item) => item.heading === heading);

      for (const { entry } of entries) {
        const text = entry.replace(/^- [0-9a-f]{7,}: /, "");
        const earlier = shown.get(text);

        if (earlier) {
          earlier.alsoIn.push(pkg.name);
        } else {
          shown.set(text, { heading, entry, packageName: pkg.name, alsoIn: [] });
        }
      }
    }
  }

  return [...shown.values()];
}

function buildReleaseNotes(group: WorkspacePackage[], version: string): string {
  const entries = collectNotesEntries(group, version);

  const changes = NOTES_SECTIONS.flatMap(({ title, heading }) => {
    const packages = group.flatMap(({ name }) => {
      const lines = entries
        .filter((item) => item.heading === heading && item.packageName === name)
        .map(({ entry, alsoIn }) =>
          alsoIn.length > 0 ? `${entry}\n\n  Also in ${alsoIn.join(", ")}.` : entry,
        );

      return lines.length > 0 ? [`### ${name}\n\n${lines.join("\n")}`] : [];
    });

    return packages.length > 0 ? [`## ${title}`, ...packages] : [];
  });

  const published = `Published to npm: ${group.map((pkg) => `\`${pkg.name}@${version}\``).join(", ")}.`;

  const body = [...(changes.length > 0 ? changes : ["No user-facing changes."]), published].join(
    "\n\n",
  );

  return body.length <= RELEASE_BODY_LIMIT
    ? body
    : `${body.slice(0, RELEASE_BODY_LIMIT)}\n\nThe rest is in each package's CHANGELOG.md.`;
}

function readChangelogEntries(pkg: WorkspacePackage, version: string): ChangelogEntry[] {
  const changelog = readFileSync(path.join(pkg.dir, "CHANGELOG.md"), "utf8");
  const heading = `## ${version}`;
  const lines = changelog.split("\n");
  const start = lines.indexOf(heading);

  if (start === -1) {
    stopWithError(`${pkg.name}'s CHANGELOG.md has no "${heading}" section.`);
  }

  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));

  return lines
    .slice(start + 1, end === -1 ? undefined : end)
    .join("\n")
    .split(/\n(?=### )/)
    .flatMap((section) => {
      const [heading] = section.trim().split("\n", 1);

      return section
        .split(/\n(?=- )/)
        .map((block) => block.trim())
        .filter((block) => block.startsWith("- ") && !block.startsWith("- Updated dependencies"))
        .map((entry) => ({ heading, entry }));
    });
}

function getTagCommit(tag: string): string | null {
  const result = runGitHubApi([`repos/${repository}/git/ref/tags/${tag}`]);

  if (isNotFound(result)) {
    return null;
  }

  const ref: { object: GitObject } = JSON.parse(readGhOutput(result));
  return readCommitOf(ref.object);
}

function readCommitOf(object: GitObject): string {
  if (object.type !== "tag") {
    return object.sha;
  }

  const result = runGitHubApi([`repos/${repository}/git/tags/${object.sha}`]);
  const tag: { object: GitObject } = JSON.parse(readGhOutput(result));
  return readCommitOf(tag.object);
}

function createTag(tag: string, commit: string) {
  const result = runGitHubApi([
    "--method",
    "POST",
    `repos/${repository}/git/refs`,
    "-f",
    `ref=refs/tags/${tag}`,
    "-f",
    `sha=${commit}`,
  ]);

  if (result.status !== 0 && getTagCommit(tag) !== commit) {
    stopWithError(`Could not create tag ${tag}: ${result.stderr.trim()}`);
  }

  console.log(`Tagged ${tag} at ${commit}.`);
}

function getRelease(tag: string): unknown {
  const result = runGitHubApi([`repos/${repository}/releases/tags/${tag}`]);
  return isNotFound(result) ? null : JSON.parse(readGhOutput(result));
}

function isOlderThanLatestRelease(version: string): boolean {
  const result = runGitHubApi([`repos/${repository}/releases/latest`]);

  if (isNotFound(result)) {
    return false;
  }

  const latest: { tag_name: string } = JSON.parse(readGhOutput(result));
  const latestVersion = latest.tag_name
    .slice(latest.tag_name.lastIndexOf("@") + 1)
    .replace(/^v/, "");
  return compareVersions(latestVersion, version) > 0;
}

function compareVersions(left: string, right: string): number {
  const [leftParts, rightParts] = [left, right].map((version) =>
    version.split("-")[0].split(".").map(Number),
  );

  const index = leftParts.findIndex((part, position) => part !== rightParts[position]);
  return index === -1 ? 0 : leftParts[index] - rightParts[index];
}

function createRelease(release: Release) {
  const input = path.join(mkdtempSync(path.join(os.tmpdir(), "github-release-")), "release.json");
  writeFileSync(input, JSON.stringify(release));

  const result = runGitHubApi([
    "--method",
    "POST",
    `repos/${repository}/releases`,
    "--input",
    input,
  ]);

  if (result.status !== 0 && getRelease(release.tag_name) === null) {
    stopWithError(`Could not create release ${release.tag_name}: ${result.stderr.trim()}`);
  }

  console.log(`Released ${release.tag_name}.`);
}

function runGitHubApi(args: string[]): SpawnSyncReturns<string> {
  return spawnSync("gh", ["api", ...args], { encoding: "utf8" });
}

function isNotFound(result: SpawnSyncReturns<string>): boolean {
  return result.status !== 0 && result.stderr.includes("(HTTP 404)");
}

function readGhOutput(result: SpawnSyncReturns<string>): string {
  if (result.status !== 0) {
    stopWithError(`gh api failed: ${result.stderr.trim()}`);
  }

  return result.stdout;
}

function runGit(args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function readRequiredEnv(name: string): string {
  return process.env[name] ?? stopWithError(`${name} is not set.`);
}

function stopWithError(message: string): never {
  console.error(`::error::${message}`);
  process.exit(1);
}
