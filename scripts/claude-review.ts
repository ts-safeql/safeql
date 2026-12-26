import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";

type Mode = "review" | "reply" | "learn" | "skip";

type PullRequest = {
  merged: boolean;
  head: { sha: string; repo: { full_name: string } | null };
};

type ChangedFile = { filename: string; additions: number; deletions: number; patch?: string };

type IssueEvent = { event: string; actor: { login: string } | null; label?: { name: string } };

type Finding = { path: string; line: number; title: string; body: string; proof: string };

type Review = {
  score: number;
  summary: string;
  findings: Finding[];
  fixed: number[];
  replies: { commentId: number; body: string }[];
  memory: string;
};

type ReviewResult = { mode: string; sha: string; review: Review };

type ReviewText = { body: string; comments: LineComment[] };

type LineComment = { path: string; line: number; side: "RIGHT"; body: string };

type ReviewThread = {
  id: string;
  isResolved: boolean;
  comments: { nodes: { databaseId: number; author: { login: string } | null }[] };
};

type ThreadsResponse = {
  data: { repository: { pullRequest: { reviewThreads: { nodes: ReviewThread[] } } } };
};

type Status = { state: "pending" | "success" | "failure" | "error"; description: string };

type Request = { method: "POST" | "PUT"; route: string; body: unknown };

const MAX_CODE_LINES = 500;
const MAX_MEMORY_LENGTH = 12_000;
const MEMORY_BRANCH = "claude-review-memory";

const NOT_CODE =
  /(^|\/)(test|tests|docs|demos|generated|\.changeset|\.agents)\/|\.(md|sql|json|snap)$|\.spec\.ts$|pnpm-lock\.yaml$/;

const repository = readRequiredEnv("GITHUB_REPOSITORY");
const pullNumber = readRequiredEnv("PR_NUMBER");
const [, , command] = process.argv;

if (command === "start") {
  startReview();
} else {
  sendResult();
}

function startReview() {
  const pull: PullRequest = readGitHub(`pulls/${pullNumber}`);
  const { sha } = pull.head;
  const mode = findMode(pull);

  if (mode === "review" || mode === "reply") {
    setStatus(sha, { state: "pending", description: "Reviewing" });
  }

  writeOutput("mode", mode);
  writeOutput("head-sha", sha);
  writeOutput("schema", JSON.stringify(readSchema()));
}

function findMode({ merged, head }: PullRequest): Mode {
  if (head.repo?.full_name !== repository) {
    console.log("Skipping: the branch is in another repository, and its code can't be trusted.");
    return "skip";
  }

  if (!isLabeledByOwner()) {
    console.log("Skipping: the owner didn't add the label.");
    return "skip";
  }

  if (process.env.EVENT !== "pull_request_target") {
    return "reply";
  }

  if (process.env.ACTION === "closed") {
    return merged ? "learn" : "skip";
  }

  const lines = countCodeLines();

  if (lines <= MAX_CODE_LINES) {
    return "review";
  }

  createReview(head.sha, {
    body: `**1/5: rejected, this PR is too big to review.** It changes ${lines} lines of code, not counting tests and docs. The limit is ${MAX_CODE_LINES}. Split it into PRs that each work on their own.`,
    comments: [],
  });

  setStatus(head.sha, { state: "failure", description: `1/5: too big (${lines} lines)` });
  return "skip";
}

function isLabeledByOwner(): boolean {
  const labeled = readGitHubPages<IssueEvent>(`issues/${pullNumber}/events`).findLast((event) => {
    return event.event === "labeled" && event.label?.name === readRequiredEnv("LABEL");
  });

  return labeled?.actor?.login === readRequiredEnv("OWNER");
}

function countCodeLines(): number {
  return readChangedFiles()
    .filter(({ filename }) => !NOT_CODE.test(filename))
    .reduce((total, { additions, deletions }) => total + additions + deletions, 0);
}

function sendResult() {
  const mode = readRequiredEnv("MODE");
  const sha = readRequiredEnv("HEAD_SHA");
  const result = process.env.RESULT;

  if (!result) {
    if (mode !== "learn") {
      setStatus(sha, { state: "error", description: "The review didn't finish" });
    }

    stopWithError("Claude returned no result.");
  }

  const review: Review = JSON.parse(result);

  if (mode !== "learn") {
    sendReview({ mode, sha, review });
  }

  saveMemory(review.memory);
}

function sendReview({ mode, sha, review }: ReviewResult) {
  const { score, summary, findings, fixed, replies } = review;

  for (const { commentId, body } of replies) {
    sendToGitHub({
      method: "POST",
      route: `pulls/${pullNumber}/comments/${commentId}/replies`,
      body: { body },
    });
  }

  resolveThreads(fixed);

  if (mode === "review" || findings.length > 0) {
    createReview(sha, buildReview(`**${score}/5.** ${summary}`, findings));
  } else if (replies.length === 0) {
    sendToGitHub({
      method: "POST",
      route: `issues/${pullNumber}/comments`,
      body: { body: summary },
    });
  }

  setStatus(sha, {
    state: score === 5 ? "success" : "failure",
    description: `${score}/5`,
  });
}

function buildReview(intro: string, findings: Finding[]): ReviewText {
  const diffLines = new Map(
    readChangedFiles().map(({ filename, patch = "" }) => [filename, listDiffLines(patch)]),
  );

  const isInDiff = ({ path, line }: Finding) => diffLines.get(path)?.has(line) === true;

  const others = findings
    .filter((finding) => !isInDiff(finding))
    .map((finding) => `\`${finding.path}:${finding.line}\` ${formatFinding(finding)}`);

  const comments = findings.filter(isInDiff).map((finding) => {
    const { path, line } = finding;
    return { path, line, side: "RIGHT", body: formatFinding(finding) } as const;
  });

  return { body: [intro, ...others].join("\n\n"), comments };
}

function formatFinding({ title, body, proof }: Finding): string {
  const details = proof
    ? `<details><summary>Proof</summary>\n\n${proof}\n\n</details>`
    : "I couldn't prove this one.";

  return `**${title}**\n\n${body}\n\n${details}`;
}

function listDiffLines(patch: string): Set<number> {
  const lines = new Set<number>();
  let current = 0;

  for (const line of patch.split("\n")) {
    const [, start] = /^@@ -\S+ \+(\d+)/.exec(line) ?? [];

    if (start !== undefined) {
      current = Number(start);
    } else if (!line.startsWith("-") && !line.startsWith("\\")) {
      lines.add(current);
      current += 1;
    }
  }

  return lines;
}

function resolveThreads(commentIds: number[]) {
  if (commentIds.length === 0) {
    return;
  }

  const [owner, name] = repository.split("/");

  const response: ThreadsResponse = runGraphQL(
    `{ repository(owner: "${owner}", name: "${name}") { pullRequest(number: ${pullNumber}) { reviewThreads(first: 100) { nodes { id isResolved comments(first: 1) { nodes { databaseId author { login } } } } } } } }`,
  );

  for (const thread of response.data.repository.pullRequest.reviewThreads.nodes) {
    const [comment] = thread.comments.nodes;
    const isOwn = comment?.author?.login === "github-actions";

    if (isOwn && !thread.isResolved && commentIds.includes(comment.databaseId)) {
      runGraphQL(
        `mutation { resolveReviewThread(input: { threadId: "${thread.id}" }) { thread { id } } }`,
      );
    }
  }
}

function saveMemory(memory: string) {
  if (memory === "") {
    return;
  }

  if (memory.length > MAX_MEMORY_LENGTH) {
    stopWithError(`The memory has ${memory.length} characters. The limit is ${MAX_MEMORY_LENGTH}.`);
  }

  const file: { sha: string } = readGitHub(`contents/memory.md?ref=${MEMORY_BRANCH}`);

  sendToGitHub({
    method: "PUT",
    route: "contents/memory.md",
    body: {
      message: `Learn from #${pullNumber}`,
      content: Buffer.from(memory).toString("base64"),
      sha: file.sha,
      branch: MEMORY_BRANCH,
    },
  });
}

function createReview(sha: string, review: ReviewText) {
  sendToGitHub({
    method: "POST",
    route: `pulls/${pullNumber}/reviews`,
    body: { ...review, commit_id: sha, event: "COMMENT" },
  });
}

function setStatus(sha: string, status: Status) {
  sendToGitHub({
    method: "POST",
    route: `statuses/${sha}`,
    body: { ...status, context: "Claude review" },
  });
}

function readSchema(): unknown {
  return JSON.parse(readFileSync(new URL("claude-review.schema.json", import.meta.url), "utf8"));
}

function readChangedFiles(): ChangedFile[] {
  return readGitHubPages(`pulls/${pullNumber}/files`);
}

function readGitHub<T>(route: string): T {
  return JSON.parse(runGitHubApi([`repos/${repository}/${route}`]));
}

function readGitHubPages<T>(route: string): T[] {
  const pages = runGitHubApi([
    "--paginate",
    "--slurp",
    `repos/${repository}/${route}?per_page=100`,
  ]);

  return JSON.parse(pages).flat();
}

function sendToGitHub({ method, route, body }: Request) {
  runGitHubApi(
    ["--method", method, `repos/${repository}/${route}`, "--input", "-"],
    JSON.stringify(body),
  );
}

function runGraphQL(query: string) {
  return JSON.parse(runGitHubApi(["graphql", "-f", `query=${query}`]));
}

function runGitHubApi(args: string[], input?: string): string {
  const result = spawnSync("gh", ["api", ...args], {
    encoding: "utf8",
    input,
    maxBuffer: 64 * 1024 * 1024,
  });

  if (result.status !== 0) {
    stopWithError(`gh api ${args.join(" ")} failed: ${result.stderr.trim()}`);
  }

  return result.stdout;
}

function writeOutput(name: string, value: string) {
  appendFileSync(readRequiredEnv("GITHUB_OUTPUT"), `${name}=${value}\n`);
}

function readRequiredEnv(name: string): string {
  return process.env[name] ?? stopWithError(`${name} is not set.`);
}

function stopWithError(message: string): never {
  console.error(`::error::${message}`);
  process.exit(1);
}
