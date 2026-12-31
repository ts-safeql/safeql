import type { PlaygroundFiles } from "../checker/checker";
import { createAnswer, formatAnswer } from "./answer";
import { CheckRunner } from "./check-runner";
import { createGuide } from "./guide";

const MAX_SIZE = 1_000_000;
const MAX_BYTES = MAX_SIZE * 4;
const TOO_LARGE = "The schema and the code can have up to 1,000,000 characters together.";
const MISSING_FILES = 'Send "schema" and "code", as form fields or as JSON.';

const runner = new CheckRunner();

export default { fetch: answerRequest };

async function answerRequest(request: Request): Promise<Response> {
  const { origin } = new URL(request.url);

  if (request.method !== "POST") {
    return createText(createGuide(origin));
  }

  if (Number(request.headers.get("content-length")) > MAX_BYTES) {
    return createText(TOO_LARGE, 413);
  }

  const files = await readFiles(request);

  if (!files) {
    return createText(`${MISSING_FILES}\n\n${createGuide(origin)}`, 400);
  }

  if (files.schema.length + files.code.length > MAX_SIZE) {
    return createText(TOO_LARGE, 413);
  }

  const reply = await runner.run(files);

  if ("failure" in reply) {
    return createText(reply.failure, 422);
  }

  const answer = await createAnswer({ files, result: reply.result, origin });
  const wantsJson = request.headers.get("accept")?.includes("application/json");
  return wantsJson ? Response.json(answer) : createText(formatAnswer(answer));
}

async function readFiles(request: Request): Promise<PlaygroundFiles | null> {
  const isJson = request.headers.get("content-type")?.includes("application/json");

  try {
    const { schema, code } = isJson
      ? await request.json()
      : Object.fromEntries(await request.formData());

    return typeof schema === "string" && typeof code === "string" ? { schema, code } : null;
  } catch {
    return null;
  }
}

function createText(text: string, status = 200): Response {
  return new Response(`${text}\n`, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}
