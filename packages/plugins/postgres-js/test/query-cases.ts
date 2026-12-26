export type Report = { error: string; at: string };

type Options = Record<string, unknown>;

export function createQueryCases<Rule>(withConnection: (options?: Options) => Rule) {
  const accept = (name: string, code: string, options?: Options) => ({
    name: `should accept ${name}`,
    options: withConnection(options),
    code: toSource(code),
  });

  const report = (name: string, code: string, ...reports: Report[]) => ({
    ...accept(name, code),
    name: `should report ${name}`,
    errors: reports.map(({ error, at }) => ({
      messageId: "invalidQuery" as const,
      data: { error },
      ...findPosition(toSource(code), at),
    })),
  });

  return { accept, report };
}

export function toSource(code: string) {
  return `import postgres from "postgres";\nconst sql = postgres();\n${code}`;
}

function findPosition(code: string, text: string) {
  const before = code.slice(0, code.indexOf(text)).split("\n");
  return { line: before.length, column: (before.at(-1) ?? "").length + 1 };
}
