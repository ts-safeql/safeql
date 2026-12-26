import type {
  ChooseConnectionParams,
  ConnectionChoice,
  EntityClass,
  PluginConnection,
} from "@ts-safeql/plugin-utils";
import {
  type DataSourceName,
  type Injection,
  type QueryOrigin,
  QueryOriginReader,
} from "./query-origin";

type DatabaseConfig = { names?: string[] };

type Reason<Connection> = { connection: Connection; reason: string };

export class DatabaseChooser<Config extends DatabaseConfig> {
  constructor(private readonly connections: readonly PluginConnection<Config>[]) {}

  choose({ context }: ChooseConnectionParams<Config>): ConnectionChoice<Config> | undefined {
    const program = context.unstable_typescript;

    if (program === null) {
      return undefined;
    }

    const { checker, tsNode } = program;
    const origins = new QueryOriginReader(checker).read(tsNode);
    const [first] = this.connections;

    const { connection, reason } = pickAgreed(origins.map((origin) => this.findByOrigin(origin))) ??
      pickAgreed(origins.map((origin) => this.findByClass(origin))) ?? {
        connection: first,
        reason: "it is the first connection, and nothing here names another",
      };

    return { connection, note: `Checked against "${this.toLabel(connection)}": ${reason}.` };
  }

  private findByOrigin({ injection, entity, names }: QueryOrigin) {
    return (
      (injection && this.findInjected(injection)) ??
      this.findByEntity(entity) ??
      this.findByName(names)
    );
  }

  private findByClass({ classInjections }: QueryOrigin) {
    const found = classInjections.map((injection) => {
      return this.findInjected(injection) ?? this.findByEntity(injection.entity);
    });

    const agreed = found.includes(undefined) ? undefined : pickAgreed(found);
    return agreed && { ...agreed, reason: "it is the only database injected into this class" };
  }

  private findInjected({ name }: Injection) {
    return name === undefined
      ? this.findByLongestName({ text: "default" }, "it is injected without a name")
      : this.findByLongestName(name, `it is injected with ${name.text}`);
  }

  private findByEntity(entity: EntityClass | undefined) {
    if (entity === undefined) {
      return undefined;
    }

    const reason = `its data source lists the entity ${entity.name}`;
    const owners = this.connections.filter((connection) => connection.hasEntity(entity));
    return pickAgreed(owners.map((connection) => ({ connection, reason })));
  }

  private findByName(names: readonly DataSourceName[]) {
    return names
      .map((name) => this.findByLongestName(name, `the query runs on ${name.text}`))
      .find((found) => found !== undefined);
  }

  private findByLongestName({ text, value = text }: DataSourceName, reason: string) {
    const texts = [splitWords(text), splitWords(value)];

    const matches = this.connections.map((connection) => {
      const names = (connection.config.names ?? []).map(splitWords);
      const matching = names.filter((words) => texts.some((each) => hasWords(each, words)));
      return { connection, reason, length: Math.max(0, ...matching.map((words) => words.length)) };
    });

    const longest = Math.max(1, ...matches.map(({ length }) => length));
    return pickAgreed(matches.filter(({ length }) => length === longest));
  }

  private toLabel(connection: PluginConnection<Config>): string {
    const [name] = connection.config.names ?? [];
    return name ?? `connection ${this.connections.indexOf(connection) + 1}`;
  }
}

function pickAgreed<Connection>(
  reasons: readonly (Reason<Connection> | undefined)[],
): Reason<Connection> | undefined {
  const found = reasons.filter((reason) => reason !== undefined);
  const connections = new Set(found.map(({ connection }) => connection));
  const [agreed] = found;
  return connections.size === 1 ? agreed : undefined;
}

function splitWords(text: string): string[] {
  const words = text.match(/\p{Lu}+(?!\p{Ll})|\p{Lu}?\p{Ll}+|\p{Lo}+|\d+/gu) ?? [];
  return words.map((word) => word.toLowerCase());
}

function hasWords(text: readonly string[], words: readonly string[]): boolean {
  return ` ${text.join(" ")} `.includes(` ${words.join(" ")} `);
}
