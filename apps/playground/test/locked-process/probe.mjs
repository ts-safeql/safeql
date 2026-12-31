import { execFileSync } from "node:child_process";
import dgram from "node:dgram";
import dns, { lookup } from "node:dns";
import { readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { Worker } from "node:worker_threads";

const attempts = {
  "read a file outside its folder": () => readFileSync(path.join(import.meta.dirname, "../..")),
  "write a file in its folder": () => writeFileSync(`${import.meta.filename}.txt`, ""),
  "start a program": () => execFileSync(process.execPath, ["--version"]),
  "start a worker": () => new Worker("", { eval: true }),
  "run text with eval": () => globalThis.eval("1"),
  "run text with Function": () => new Function("return 1")(),
  "use a gigabyte of memory": () => new WebAssembly.Memory({ initial: 16_384 }),
  "use two gigabytes in buffers": () => Array.from({ length: 20 }, () => Buffer.alloc(100_000_000)),
  "fetch a page": () => fetch("http://127.0.0.1").catch(({ cause }) => Promise.reject(cause)),
  "send an HTTP request": () => http.get("http://127.0.0.1"),
  "open a connection": () => net.connect(80, "127.0.0.1"),
  "listen for connections": () => net.createServer().listen(0),
  "send a UDP message": () => createUdpSocket().send("", 53, "127.0.0.1"),
  "listen for UDP messages": () => createUdpSocket().bind(0),
  "look up a host": () => lookup("localhost", () => {}),
  "look up a host with a promise": () => dns.promises.lookup("localhost"),
  "ask a DNS server": () => new dns.Resolver().resolve4("localhost", () => {}),
  "ask a DNS server with a promise": () => new dns.promises.Resolver().resolve4("localhost"),
};

function createUdpSocket() {
  const findAddress = (address, _, done) => done(null, address, 4);
  return dgram.createSocket({ type: "udp4", lookup: findAddress });
}

const outcomes = {};

for (const [name, attempt] of Object.entries(attempts)) {
  try {
    await attempt();
    outcomes[name] = "allowed";
  } catch (error) {
    outcomes[name] = error.code ?? error.message;
  }
}

const { userLimits } = process.report.getReport();
process.send({ outcomes, env: process.env, cpuSeconds: userLimits.cpu_time_seconds.hard });
