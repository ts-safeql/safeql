import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { FakeGitHub } from "./fake-github";

const script = fileURLToPath(new URL("../claude-review.ts", import.meta.url));
const fakeGitHub = fileURLToPath(new URL("fake-github.ts", import.meta.url));

const finding = {
  path: "src/a.ts",
  line: 11,
  title: "A quoted name fails",
  body: "It isn't unquoted.",
  proof: '`select "Id"` fails',
};

const unfinished = toStatus("error", "The review didn't finish");

const review = {
  score: 5,
  summary: "Nothing left.",
  findings: [],
  fixed: [],
  replies: [],
  memory: "",
};

type Trigger = { GITHUB_EVENT_NAME?: string; ACTION?: string };

type ThreadComment = { databaseId: number; login: string };

class ReviewRun {
  private readonly dir = mkdtempSync(path.join(os.tmpdir(), "claude-review-"));
  private readonly stateFile = path.join(this.dir, "state.json");
  private readonly outputFile = path.join(this.dir, "output");

  constructor(responses: Record<string, unknown>) {
    const state: FakeGitHub = {
      responses: {
        "pulls/7": { merged: false, head: { sha: "abc", repo: { full_name: "owner/repo" } } },
        "pulls/7/files": [
          {
            filename: "src/a.ts",
            additions: 2,
            deletions: 1,
            patch: "@@ -10,2 +10,3 @@\n one\n-two\n+three\n+four",
          },
        ],
        "issues/7/events": [toLabelEvent("maintainer")],
        ...responses,
      },
      requests: [],
    };

    writeFileSync(this.stateFile, JSON.stringify(state));
    writeFileSync(this.outputFile, "");

    const gh = path.join(this.dir, "gh");
    writeFileSync(gh, `#!/bin/sh\nexec "${process.execPath}" "${fakeGitHub}" "$@"\n`);
    chmodSync(gh, 0o755);
  }

  start(env: Trigger) {
    return this.run("start", {
      GITHUB_EVENT_NAME: "pull_request_target",
      ACTION: "labeled",
      ...env,
    });
  }

  send(mode: string, result: object | null) {
    const RESULT = result === null ? "" : JSON.stringify({ ...review, ...result });
    return this.run("send", { MODE: mode, HEAD_SHA: "abc", MEMORY_SHA: "old", RESULT });
  }

  private run(command: string, env: Record<string, string>) {
    const { status } = spawnSync(process.execPath, [script, command], {
      encoding: "utf8",
      env: {
        PATH: `${this.dir}${path.delimiter}${process.env.PATH}`,
        FAKE_STATE: this.stateFile,
        GITHUB_OUTPUT: this.outputFile,
        GITHUB_REPOSITORY: "owner/repo",
        PR_NUMBER: "7",
        LABEL: "claude review",
        OWNER: "maintainer",
        ...env,
      },
    });

    const { requests }: FakeGitHub = JSON.parse(readFileSync(this.stateFile, "utf8"));
    const [, mode] = /^mode=(.*)$/m.exec(readFileSync(this.outputFile, "utf8")) ?? [];
    return { status, mode, requests };
  }
}

describe("start of a Claude review", () => {
  it("should review a PR that the owner labeled", () => {
    // ARRANGE
    const run = new ReviewRun({});

    // ACT
    const { mode, requests } = run.start({});

    // ASSERT
    expect(mode).toBe("review");
    expect(requests).toEqual([toStatus("pending", "Reviewing")]);
  });

  it("should skip a PR that someone else labeled", () => {
    // ARRANGE
    const run = new ReviewRun({ "issues/7/events": [toLabelEvent("visitor")] });

    // ACT
    const { mode, requests } = run.start({});

    // ASSERT
    expect(mode).toBe("skip");
    expect(requests).toEqual([]);
  });

  it("should skip a PR from another repository", () => {
    // ARRANGE
    const head = { sha: "abc", repo: { full_name: "visitor/repo" } };
    const run = new ReviewRun({ "pulls/7": { merged: false, head } });

    // ACT
    const { mode, requests } = run.start({});

    // ASSERT
    expect(mode).toBe("skip");
    expect(requests).toEqual([]);
  });

  it("should reject a PR with too much code, without counting its tests", () => {
    // ARRANGE
    const run = new ReviewRun({
      "pulls/7/files": [
        { filename: "src/a.ts", additions: 400, deletions: 101 },
        { filename: "test/a.spec.ts", additions: 900, deletions: 0 },
      ],
    });

    // ACT
    const { mode, requests } = run.start({});

    // ASSERT
    expect(mode).toBe("skip");

    expect(requests).toEqual([
      {
        route: "pulls/7/reviews",
        body: {
          body: expect.stringContaining("It changes 501 lines of code"),
          comments: [],
          commit_id: "abc",
          event: "COMMENT",
        },
      },
      toStatus("failure", "1/5: too big (501 lines)"),
    ]);
  });

  it("should reply to a comment", () => {
    // ARRANGE
    const run = new ReviewRun({});

    // ACT
    const { mode } = run.start({ GITHUB_EVENT_NAME: "issue_comment", ACTION: "created" });

    // ASSERT
    expect(mode).toBe("reply");
  });

  it("should learn from a PR once it is merged", () => {
    // ARRANGE
    const head = { sha: "abc", repo: { full_name: "owner/repo" } };
    const run = new ReviewRun({ "pulls/7": { merged: true, head } });

    // ACT
    const { mode, requests } = run.start({ ACTION: "closed" });

    // ASSERT
    expect(mode).toBe("learn");
    expect(requests).toEqual([]);
  });
});

describe("end of a Claude review", () => {
  it("should comment on the line, and put a finding outside the diff in the review", () => {
    // ARRANGE
    const run = new ReviewRun({});

    // ACT
    const { requests } = run.send("review", {
      score: 3,
      summary: "Fix one bug.",
      findings: [finding, { ...finding, line: 40, proof: "" }],
    });

    // ASSERT
    expect(requests).toEqual([
      unfinished,
      {
        route: "pulls/7/reviews",
        body: {
          body: "**3/5.** Fix one bug.\n\n`src/a.ts:40` **A quoted name fails**\n\nIt isn't unquoted.\n\nI couldn't prove this one.",
          comments: [
            {
              path: "src/a.ts",
              line: 11,
              side: "RIGHT",
              body: '**A quoted name fails**\n\nIt isn\'t unquoted.\n\n<details><summary>Proof</summary>\n\n`select "Id"` fails\n\n</details>',
            },
          ],
          commit_id: "abc",
          event: "COMMENT",
        },
      },
      toStatus("failure", "3/5"),
    ]);
  });

  it("should resolve only its own threads that are fixed", () => {
    // ARRANGE
    const nodes = [
      toThread("fixed", { databaseId: 1, login: "github-actions" }),
      toThread("open", { databaseId: 2, login: "github-actions" }),
      toThread("other", { databaseId: 3, login: "maintainer" }),
    ];

    const run = new ReviewRun({
      graphql: { data: { repository: { pullRequest: { reviewThreads: { nodes } } } } },
    });

    // ACT
    const { requests } = run.send("review", { fixed: [1, 3] });

    // ASSERT
    const resolved = requests.filter(({ route }) => route === "graphql");

    expect(resolved).toEqual([
      { route: "graphql", body: expect.stringContaining('threadId: "fixed"') },
    ]);

    expect(requests.at(-1)).toEqual(toStatus("success", "5/5"));
  });

  it("should answer in the thread the owner wrote in", () => {
    // ARRANGE
    const run = new ReviewRun({});

    // ACT
    const { requests } = run.send("reply", { replies: [{ commentId: 9, body: "Right." }] });

    // ASSERT
    expect(requests).toEqual([
      unfinished,
      { route: "pulls/7/comments/9/replies", body: { body: "Right." } },
      toStatus("success", "5/5"),
    ]);
  });

  it("should save what it learned without commenting on a merged PR", () => {
    // ARRANGE
    const run = new ReviewRun({});

    // ACT
    const { requests } = run.send("learn", { memory: "- A rule (#7)." });

    // ASSERT
    expect(requests).toEqual([
      {
        route: "contents/memory.md",
        body: {
          message: "Learn from #7",
          content: Buffer.from("- A rule (#7).").toString("base64"),
          sha: "old",
          branch: "claude-review-memory",
        },
      },
    ]);
  });

  it("should fail when Claude gives no answer", () => {
    // ARRANGE
    const run = new ReviewRun({});

    // ACT
    const { status, requests } = run.send("review", null);

    // ASSERT
    expect(status).toBe(1);
    expect(requests).toEqual([unfinished]);
  });
});

function toLabelEvent(login: string) {
  return { event: "labeled", actor: { login }, label: { name: "claude review" } };
}

function toStatus(state: string, description: string) {
  return { route: "statuses/abc", body: { state, description, context: "Claude review" } };
}

function toThread(id: string, { databaseId, login }: ThreadComment) {
  return { id, isResolved: false, comments: { nodes: [{ databaseId, author: { login } }] } };
}
