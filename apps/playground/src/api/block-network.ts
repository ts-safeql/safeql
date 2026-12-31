import dgram from "node:dgram";
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";

const refuse = () => {
  throw new Error("This process can't use the network");
};

Object.assign(net.Socket.prototype, { connect: refuse });
Object.assign(net.Server.prototype, { listen: refuse });
Object.assign(dgram.Socket.prototype, { bind: refuse });

for (const lookups of [
  dns,
  dns.promises,
  dns.Resolver.prototype,
  dns.promises.Resolver.prototype,
]) {
  const names = Object.getOwnPropertyNames(lookups).filter((name) => {
    return /^(lookup|resolve|reverse)/.test(name);
  });

  Object.assign(lookups, Object.fromEntries(names.map((name) => [name, refuse])));
}

syncBuiltinESMExports();
