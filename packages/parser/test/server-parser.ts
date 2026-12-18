import { once } from "node:events";
import net from "node:net";
import postgres from "postgres";
import { PG_VERSION_NUM } from "../src/generated/constants";

export type ServerReading =
  { readonly tree: Buffer } | { readonly error: string; readonly position: number | null };

const CONNECTIONS = 4;
const MAJOR_VERSION = Math.floor(PG_VERSION_NUM / 10_000);

export class ServerParser {
  private readonly connections: readonly ServerConnection[];

  private constructor(connections: readonly ServerConnection[]) {
    this.connections = connections;
  }

  static async connect(url: string): Promise<ServerParser> {
    const connections = Array.from({ length: CONNECTIONS }, () => new ServerConnection(url));
    const [first] = connections;
    const tls = first.readTlsSetting();

    if (tls !== false) {
      throw new Error(
        `The connection asks for TLS (${tls}), but the comparison reads PostgreSQL's notices from an unencrypted connection. Use a local PostgreSQL ${MAJOR_VERSION} server without TLS.`,
      );
    }

    const version = await first.readMajorVersion();

    if (version !== MAJOR_VERSION) {
      await Promise.all(connections.map((connection) => connection.close()));
      throw new Error(`The server runs PostgreSQL ${version}, not ${MAJOR_VERSION}`);
    }

    return new ServerParser(connections);
  }

  async parseAll(statements: readonly string[]): Promise<ServerReading[]> {
    const readings: ServerReading[] = [];
    let next = 0;

    await Promise.all(
      this.connections.map(async (connection) => {
        for (let index = next++; index < statements.length; index = next++) {
          readings[index] = await connection.parse(statements[index]);
        }
      }),
    );

    return readings;
  }

  async close(): Promise<void> {
    await Promise.all(this.connections.map((connection) => connection.close()));
  }
}

const NOTICE = 0x4e;
const MESSAGE_FIELD = 0x4d;
const DETAIL_FIELD = 0x44;
const RAW_PARSE_TREE = "raw parse tree:";

class ServerConnection {
  private readonly sql: postgres.Sql;
  private readonly trees: Buffer[] = [];

  constructor(url: string) {
    const options = {
      max: 1,
      prepare: false,
      fetch_types: false,
      onnotice: () => undefined,
      connection: {
        debug_print_raw_parse: "on",
        debug_pretty_print: "off",
        client_min_messages: "log",
      },
      socket: (resolved: postgres.ParsedOptions) => this.openSocket(resolved),
    };

    this.sql = postgres(url, options);
  }

  readTlsSetting(): postgres.Options<never>["ssl"] {
    return this.sql.options.ssl;
  }

  async readMajorVersion(): Promise<number> {
    const [{ server_version_num }] = await this.sql`show server_version_num`;
    return Math.floor(Number(server_version_num) / 10_000);
  }

  async parse(statement: string): Promise<ServerReading> {
    this.trees.length = 0;
    const error = await this.describe(statement);
    const [tree, ...others] = this.trees;

    if (others.length > 0) {
      throw new Error(`PostgreSQL printed ${this.trees.length} trees for one statement`);
    }

    if (tree !== undefined) {
      return { tree };
    }

    if (error === undefined) {
      throw new Error("PostgreSQL printed no tree and reported no error");
    }

    return { error: error.message, position: error.position ? Number(error.position) : null };
  }

  async close(): Promise<void> {
    await this.sql.end();
  }

  private async describe(statement: string): Promise<postgres.PostgresError | undefined> {
    try {
      await this.sql.unsafe(statement).describe();
      return undefined;
    } catch (error) {
      if (error instanceof postgres.PostgresError) {
        return error;
      }

      throw error;
    }
  }

  private async openSocket(options: postgres.ParsedOptions): Promise<net.Socket> {
    const [host] = options.host;
    const [port] = options.port;
    const socket = net.connect(port, host);
    try {
      await once(socket, "connect", {
        signal: AbortSignal.timeout(options.connect_timeout * 1000),
      });
    } catch (error) {
      socket.destroy();
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error(`${host}:${port} did not answer in ${options.connect_timeout}s`, {
          cause: error,
        });
      }
      throw error;
    }
    const reader = new MessageReader((message) => this.readNotice(message));
    socket.on("data", (chunk: Buffer) => reader.read(chunk));
    return socket;
  }

  private readNotice(message: Buffer): void {
    if (message.readUInt8(0) !== NOTICE) {
      return;
    }

    const fields = readFields(message.subarray(5));

    if (fields.get(MESSAGE_FIELD)?.toString() === RAW_PARSE_TREE) {
      this.trees.push(fields.get(DETAIL_FIELD) ?? Buffer.alloc(0));
    }
  }
}

class MessageReader {
  private readonly onMessage: (message: Buffer) => void;
  private pending = Buffer.alloc(0);

  constructor(onMessage: (message: Buffer) => void) {
    this.onMessage = onMessage;
  }

  read(chunk: Buffer): void {
    this.pending = Buffer.concat([this.pending, chunk]);

    while (this.pending.length >= 5 && this.pending.length > this.pending.readInt32BE(1)) {
      const end = this.pending.readInt32BE(1) + 1;
      this.onMessage(Buffer.from(this.pending.subarray(0, end)));
      this.pending = this.pending.subarray(end);
    }
  }
}

function readFields(body: Buffer): Map<number, Buffer> {
  const fields = new Map<number, Buffer>();

  for (let at = 0; body[at] !== 0 && at < body.length;) {
    const end = body.indexOf(0, at + 1);
    fields.set(body[at], body.subarray(at + 1, end));
    at = end + 1;
  }

  return fields;
}
