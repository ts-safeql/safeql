import type { PGlite } from "@electric-sql/pglite";
import { Duplex } from "node:stream";

type WriteCallback = (error?: Error | null) => void;

export class PGliteSocket extends Duplex {
  constructor(private readonly database: PGlite) {
    super();
  }

  get readyState() {
    return this.destroyed ? "closed" : "open";
  }

  override _read() {}

  override _write(messages: Buffer, _encoding: BufferEncoding, callback: WriteCallback) {
    this.sendMessages(messages).then(() => callback(), callback);
  }

  override _final(callback: WriteCallback) {
    this.closeDatabase().then(() => callback(), callback);
  }

  private async sendMessages(messages: Buffer): Promise<void> {
    this.push(await this.database.execProtocolRaw(messages));
  }

  private async closeDatabase(): Promise<void> {
    await this.database.close();
    this.destroy();
  }
}
