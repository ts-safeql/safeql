import { type PGlite, protocol } from "@electric-sql/pglite";

const { serialize } = protocol;

/** Gives SafeQL's database host the parts of a Postgres.js connection it uses, on top of PGlite. */
export class PGliteConnection {
  readonly options = { prepare: false, connection: {} };

  constructor(private readonly database: PGlite) {}

  unsafe(text: string) {
    return {
      describe: () => this.describe(text),
      simple: () => this.runStatements(text),
      then: <T>(resolve: (rows: unknown[]) => T, reject: (error: unknown) => T) => {
        return this.runStatements(text).then(([rows]) => resolve(rows), reject);
      },
    };
  }

  end(): Promise<void> {
    return this.database.close();
  }

  private async runStatements(text: string): Promise<unknown[][]> {
    const results = await this.database.exec(text);
    return results.map(({ rows }) => rows);
  }

  private async describe(text: string) {
    const request = joinBytes([
      serialize.parse({ text }),
      serialize.describe({ type: "S" }),
      serialize.sync(),
    ]);

    const { messages } = await this.database.runExclusive(() => {
      return this.database.execProtocol(request);
    });
    const params = messages.find(
      (message) => message instanceof protocol.messages.ParameterDescriptionMessage,
    );
    const row = messages.find(
      (message) => message instanceof protocol.messages.RowDescriptionMessage,
    );

    const columns = (row?.fields ?? []).map((field) => ({
      name: field.name,
      type: field.dataTypeID,
      table: field.tableID,
      number: field.columnID,
    }));

    return { types: params?.dataTypeIDs ?? [], columns };
  }
}

function joinBytes(parts: readonly Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((total, { length }) => total + length, 0));
  let offset = 0;

  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }

  return joined;
}
