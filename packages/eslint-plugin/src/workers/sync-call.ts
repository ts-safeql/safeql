import {
  MessageChannel,
  type MessagePort,
  Worker,
  receiveMessageOnPort,
  workerData,
} from "node:worker_threads";
import { pathToFileURL } from "node:url";

type AsyncHandler = (...args: never[]) => Promise<unknown>;

type AsyncHandlers = Readonly<Record<string, AsyncHandler>>;

type Call = Readonly<{ id: number; name: string; args: never[] }>;

/** Answers one call, or every call when the worker itself failed and `id` is `null`. */
type Reply = Readonly<{ id: number | null; result?: unknown; error?: unknown }>;

interface Channel {
  readonly port: MessagePort;
  readonly signal: Int32Array;
}

interface WorkerChannel {
  readonly worker: Worker;
  readonly port: MessagePort;
  readonly signal: Int32Array;
}

export function createSyncCall<Handlers extends AsyncHandlers>(file: string, timeout: number) {
  let channel: WorkerChannel | null = null;
  let lastId = 0;

  const start = (): WorkerChannel => {
    const started = startWorker(file);

    started.worker.once("exit", () => {
      channel = channel === started ? null : channel;
    });

    return started;
  };

  const stop = ({ worker }: WorkerChannel, error: unknown) => {
    channel = null;
    void worker.terminate();
    return error;
  };

  return <Name extends keyof Handlers>(
    name: Name,
    ...args: Parameters<Handlers[Name]>
  ): Awaited<ReturnType<Handlers[Name]>> => {
    const current = (channel ??= start());
    const id = ++lastId;
    Atomics.store(current.signal, 0, 0);
    current.port.postMessage({ id, name, args });

    if (Atomics.wait(current.signal, 0, 0, timeout) === "timed-out") {
      const message = `The SafeQL worker did not answer within ${timeout / 1000} seconds`;
      throw stop(current, new Error(message));
    }

    const reply = readReply(current.port, id);

    if (reply.id === null) {
      throw stop(current, reply.error);
    }

    if ("error" in reply) {
      throw reply.error;
    }

    return reply.result as Awaited<ReturnType<Handlers[Name]>>;
  };
}

export function handleSyncCalls(handlers: AsyncHandlers): void {
  if (!isChannel(workerData)) {
    return;
  }

  const { port, signal } = workerData;

  port.on("message", async (call: Call) => {
    try {
      port.postMessage({ id: call.id, result: await handlers[call.name](...call.args) });
    } catch (error) {
      port.postMessage({ id: call.id, error });
    }

    Atomics.store(signal, 0, 1);
    Atomics.notify(signal, 0);
  });
}

function startWorker(file: string): WorkerChannel {
  const { port1, port2 } = new MessageChannel();
  const signal = new Int32Array(new SharedArrayBuffer(4));

  const worker = new Worker(WORKER_STARTER, {
    eval: true,
    workerData: { url: pathToFileURL(file).href, port: port2, signal },
    transferList: [port2],
  });

  worker.on("error", () => undefined);
  worker.unref();
  port1.unref();
  return { worker, port: port1, signal };
}

/** Loads the worker's file, so a file that fails to load still answers the call that waits for it. */
const WORKER_STARTER = `
  const { workerData } = require("node:worker_threads");
  const { url, port, signal } = workerData;

  const reportFailure = (error) => {
    port.postMessage({ id: null, error });
    Atomics.store(signal, 0, 1);
    Atomics.notify(signal, 0);
  };

  process.once("uncaughtException", reportFailure);
  import(url).catch(reportFailure);
`;

function readReply(port: MessagePort, id: number): Reply {
  let failure: Reply | undefined;

  for (let message = receiveMessageOnPort(port); message; message = receiveMessageOnPort(port)) {
    const reply = message.message as Reply;

    if (reply.id === id) {
      return reply;
    }

    failure = reply.id === null ? reply : failure;
  }

  return failure ?? { id: null, error: new Error("The SafeQL worker answered without a reply") };
}

function isChannel(value: unknown): value is Channel {
  return typeof value === "object" && value !== null && "port" in value && "signal" in value;
}
