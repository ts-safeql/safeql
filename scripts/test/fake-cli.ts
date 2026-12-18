import { readFileSync, writeFileSync } from "node:fs";

type FakeRelease = {
  tag_name: string;
  target_commitish: string;
  prerelease: boolean;
  make_latest: string;
  body: string;
};

export type FakeState = {
  npm: Record<string, string[]>;
  tags: Record<string, string>;
  tagObjects: Record<string, string>;
  releases: Record<string, FakeRelease>;
  requests: string[];
};

const stateFile = process.env.FAKE_STATE ?? "";
const state: FakeState = JSON.parse(readFileSync(stateFile, "utf8"));
const [tool, ...args] = process.argv.slice(2);

if (tool === "npm") {
  handleNpm(args);
} else {
  handleGitHubApi(args.slice(1));
}

function handleNpm([, spec]: string[]) {
  const at = spec.lastIndexOf("@");
  const name = spec.slice(0, at);
  const version = spec.slice(at + 1);

  if (state.npm[name]?.includes(version)) {
    process.stdout.write(JSON.stringify(version));
    return;
  }

  process.stdout.write(
    JSON.stringify({ error: { code: "E404", summary: `No match for ${spec}` } }),
  );

  process.exitCode = 1;
}

function handleGitHubApi(args: string[]) {
  const method = args.includes("--method") ? args[args.indexOf("--method") + 1] : "GET";

  const route =
    args.find((arg) => arg.startsWith("repos/"))?.replace(/^repos\/[^/]+\/[^/]+\//, "") ?? "";

  state.requests.push(`${method} ${route}`);

  if (method === "GET" && route.startsWith("git/ref/tags/")) {
    handleTagRead(route.slice("git/ref/tags/".length));
  } else if (method === "POST" && route === "git/refs") {
    handleTagCreate(readField(args, "ref").replace("refs/tags/", ""), readField(args, "sha"));
  } else if (method === "GET" && route.startsWith("git/tags/")) {
    handleTagObjectRead(route.slice("git/tags/".length));
  } else if (method === "GET" && route === "releases/latest") {
    writeResponse(
      Object.values(state.releases).findLast((release) => release.make_latest === "true"),
    );
  } else if (method === "GET" && route.startsWith("releases/tags/")) {
    writeResponse(state.releases[route.slice("releases/tags/".length)]);
  } else if (method === "POST" && route === "releases") {
    handleReleaseCreate(JSON.parse(readFileSync(args[args.indexOf("--input") + 1], "utf8")));
  } else {
    writeError(400, `The fake does not answer ${method} ${route}`);
  }

  writeFileSync(stateFile, JSON.stringify(state));
}

function handleTagRead(tag: string) {
  const sha = state.tags[tag];
  const type = sha in state.tagObjects ? "tag" : "commit";
  const ref = { ref: `refs/tags/${tag}`, object: { sha, type } };
  writeResponse(sha === undefined ? undefined : ref);
}

function handleTagObjectRead(tagObject: string) {
  const sha = state.tagObjects[tagObject];
  const type = sha in state.tagObjects ? "tag" : "commit";
  writeResponse({ object: { sha, type } });
}

function handleTagCreate(tag: string, sha: string) {
  if (state.tags[tag]) {
    writeError(422, "Reference already exists");
    return;
  }

  state.tags[tag] = sha;
  writeResponse({});
}

function handleReleaseCreate(release: FakeRelease) {
  if (state.releases[release.tag_name]) {
    writeError(422, "already_exists");
    return;
  }

  state.releases[release.tag_name] = release;
  state.tags[release.tag_name] ??= release.target_commitish;
  writeResponse(release);
}

function readField(args: string[], name: string): string {
  const field = args.find((arg, index) => args[index - 1] === "-f" && arg.startsWith(`${name}=`));
  return field?.slice(name.length + 1) ?? "";
}

function writeResponse(body: unknown) {
  if (body === undefined) {
    writeError(404, "Not Found");
    return;
  }

  process.stdout.write(JSON.stringify(body));
}

function writeError(status: number, message: string) {
  process.stderr.write(`gh: ${message} (HTTP ${status})\n`);
  process.exitCode = 1;
}
