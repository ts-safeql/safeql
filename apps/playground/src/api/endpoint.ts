import type { PlaygroundFiles } from "../checker/checker";
import { createAnswer, formatAnswer } from "./answer";
import type { CheckRunner } from "./check-runner";
import { createGuide } from "./guide";

export type Endpoint = (request: Request) => Promise<Response>;

const MAX_CHARACTERS = 200_000;

export function createEndpoint(runner: Pick<CheckRunner, "run">): Endpoint {
  return async (request) => {
    const { origin } = new URL(request.url);
    const wantsJson = isJson(request.headers.get("accept"));

    const refuse = (status: number, error: string, headers?: Record<string, string>) => {
      return wantsJson
        ? Response.json({ error }, { status, headers })
        : createText(error, { status, headers });
    };

    if (request.method === "GET" || request.method === "HEAD") {
      return createText(createGuide(origin));
    }

    if (request.method !== "POST") {
      return refuse(405, "Send the files with POST.", { allow: "GET, HEAD, POST" });
    }

    const files = await readFiles(request);

    if (!files) {
      return refuse(
        400,
        `Send "schema" and "code", as form fields or as JSON. The guide is at ${origin}/check`,
      );
    }

    if (files.schema.length + files.code.length > MAX_CHARACTERS) {
      const limit = MAX_CHARACTERS.toLocaleString("en");
      return refuse(413, `The schema and the code can have up to ${limit} characters together.`);
    }

    const reply = await runner.run(files);

    if ("failure" in reply) {
      return refuse(reply.isBusy ? 503 : 422, reply.failure);
    }

    const answer = createAnswer(files, reply.result, origin);
    return wantsJson ? Response.json(answer) : createText(formatAnswer(answer));
  };
}

async function readFiles(request: Request): Promise<PlaygroundFiles | null> {
  try {
    const fields = isJson(request.headers.get("content-type"))
      ? await request.json()
      : Object.fromEntries(await request.formData());

    const schema = await readText(fields.schema);
    const code = await readText(fields.code);
    return schema === null || code === null ? null : { schema, code };
  } catch {
    return null;
  }
}

function isJson(mediaType: string | null): boolean {
  return /application\/json/i.test(mediaType ?? "");
}

async function readText(field: unknown): Promise<string | null> {
  const text = field instanceof File ? await field.text() : field;
  return typeof text === "string" ? text.replace(/^\uFEFF/, "") : null;
}

function createText(text: string, { status, headers }: ResponseInit = {}): Response {
  return new Response(`${text}\n`, {
    status,
    headers: { ...headers, "content-type": "text/plain; charset=utf-8" },
  });
}
