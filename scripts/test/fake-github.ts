import { readFileSync, writeFileSync } from "node:fs";

export type FakeGitHub = {
  responses: Record<string, unknown>;
  requests: { route: string; body: unknown }[];
};

const stateFile = process.env.FAKE_STATE ?? "";
const state: FakeGitHub = JSON.parse(readFileSync(stateFile, "utf8"));
const args = process.argv.slice(2);
const query = args.find((arg) => arg.startsWith("query="))?.slice("query=".length);
const route = args.find((arg) => arg.startsWith("repos/"))?.replace("repos/owner/repo/", "") ?? "";

if (args.includes("--method") || query?.startsWith("mutation")) {
  const body = query ?? JSON.parse(readFileSync(0, "utf8"));
  state.requests.push({ route: query ? "graphql" : route, body });
  writeFileSync(stateFile, JSON.stringify(state));
  process.stdout.write("{}");
} else {
  const response = state.responses[query ? "graphql" : route.replace(/\?.*/, "")];
  process.stdout.write(JSON.stringify(args.includes("--slurp") ? [response] : response));
}
