import net from "node:net";

export interface ProxyStats {
  readonly messages: Record<string, number>;
  readonly connections: number;
}

export type ProxyReply =
  | { readonly kind: "listening"; readonly port: number }
  | { readonly kind: "stats"; readonly stats: ProxyStats };

const PROTOCOL_VERSION_3 = 196608;

interface OpenProxyServerOptions {
  readonly targetPort: number;
  readonly oneWayDelayMs: number;
}

function openProxyServer(params: OpenProxyServerOptions) {
  const messages: Record<string, number> = {};
  let connections = 0;

  const forward = (to: net.Socket, chunk: Buffer) => {
    if (params.oneWayDelayMs === 0) {
      to.write(chunk);
      return;
    }

    setTimeout(() => to.write(chunk), params.oneWayDelayMs);
  };

  const server = net.createServer((client) => {
    connections++;
    const upstream = net.connect(params.targetPort, "127.0.0.1");
    client.setNoDelay(true);
    upstream.setNoDelay(true);
    const count = createFrontendMessageCounter(messages);

    client.on("data", (chunk) => {
      count(chunk);
      forward(upstream, chunk);
    });

    upstream.on("data", (chunk) => forward(client, chunk));
    client.on("close", () => upstream.end());
    upstream.on("close", () => client.end());
    client.on("error", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
  });

  return { server, stats: (): ProxyStats => ({ messages: { ...messages }, connections }) };
}

function createFrontendMessageCounter(messages: Record<string, number>) {
  let pending = Buffer.alloc(0);
  let started = false;

  return (chunk: Buffer) => {
    pending = Buffer.concat([pending, chunk]);

    for (;;) {
      const length = started ? getMessageLength(pending) : getStartupLength(pending);

      if (length === null) {
        return;
      }

      if (!started) {
        started = pending.readInt32BE(4) === PROTOCOL_VERSION_3;
        pending = pending.subarray(length);
        continue;
      }

      const type = String.fromCharCode(pending.readUInt8(0));
      messages[type] = (messages[type] ?? 0) + 1;
      pending = pending.subarray(length);
    }
  };
}

function getStartupLength(pending: Buffer): number | null {
  if (pending.length < 8) {
    return null;
  }

  const length = pending.readInt32BE(0);
  return pending.length < length ? null : length;
}

function getMessageLength(pending: Buffer): number | null {
  if (pending.length < 5) {
    return null;
  }

  const length = 1 + pending.readInt32BE(1);
  return pending.length < length ? null : length;
}

if (process.send !== undefined) {
  const send = (reply: ProxyReply) => process.send?.(reply);

  const [, , targetPort, oneWayDelayMs] = process.argv;

  const proxy = openProxyServer({
    targetPort: Number(targetPort),
    oneWayDelayMs: Number(oneWayDelayMs),
  });

  proxy.server.listen(0, "127.0.0.1", () => {
    const address = proxy.server.address();

    if (address !== null && typeof address !== "string") {
      send({ kind: "listening", port: address.port });
    }
  });

  process.on("message", () => send({ kind: "stats", stats: proxy.stats() }));
  process.on("disconnect", () => process.exit(0));
}
