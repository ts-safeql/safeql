import type {
  ChooseConnectionParams,
  EntityClass,
  PluginConnection,
  SafeQLPlugin,
} from "@ts-safeql/plugin-utils";
import { TsTypeFactsResolver } from "../adapters/typefacts-ts";
import { workers } from "../workers";
import type { EntityResponse } from "../workers/check-sql.messages";
import type { ResolvedConnection } from "./check-sql.rule";
import { listPluginEntries, toConnectionDescriptor } from "./connection-descriptor";

type PluginConfig = Record<string, unknown>;

type Choosable = Readonly<{
  resolved: ResolvedConnection;
  pluginConnection: PluginConnection<PluginConfig>;
}>;

export type ListConnectionsParams = Readonly<{
  node: ChooseConnectionParams<PluginConfig>["node"];
  canCheck: (resolved: ResolvedConnection) => boolean;
}>;

export class ConnectionChooser {
  private readonly plugin: SafeQLPlugin | undefined;
  private readonly choosable: readonly Choosable[];
  private readonly answers = new Map<string, readonly EntityResponse[]>();

  constructor(
    private readonly connections: readonly ResolvedConnection[],
    private readonly projectDir: string,
  ) {
    this.plugin = connections
      .flatMap(({ plugins }) => plugins.plugins)
      .find(({ chooseConnection }) => chooseConnection !== undefined);

    this.choosable = connections.flatMap((resolved) => this.toChoosable(resolved));
  }

  listConnections({ node, canCheck }: ListConnectionsParams): readonly ResolvedConnection[] {
    const [first] = this.choosable;

    if (this.choosable.length < 2 || !(first.resolved.facts instanceof TsTypeFactsResolver)) {
      return this.connections;
    }

    const candidates = this.choosable.filter(({ resolved }) => canCheck(resolved));

    if (candidates.length < 2) {
      return this.connections;
    }

    const choice = this.plugin?.chooseConnection?.({
      node,
      context: first.resolved.facts.contexts.buildTargetContext(node),
      connections: candidates.map(({ pluginConnection }) => pluginConnection),
    });

    if (choice === undefined) {
      return this.connections;
    }

    return this.connections.flatMap((resolved) => {
      const own = this.choosable.find((choosable) => choosable.resolved === resolved);

      if (own === undefined) {
        return [resolved];
      }

      return own.pluginConnection === choice.connection ? [{ ...resolved, note: choice.note }] : [];
    });
  }

  private toChoosable(resolved: ResolvedConnection): Choosable[] {
    const index = resolved.plugins.plugins.findIndex(({ name }) => name === this.plugin?.name);

    if (index === -1) {
      return [];
    }

    const pluginConnection = {
      config: resolved.connection.plugins?.[index].config ?? {},
      hasEntity: (entity: EntityClass) => this.hasEntity(resolved, entity),
    };

    return [{ resolved, pluginConnection }];
  }

  private hasEntity(resolved: ResolvedConnection, entity: EntityClass): boolean {
    const answers = this.requestAnswers(entity);
    const isListed = answers.some((answer) => answer.kind === "answer" && answer.hasEntity);
    const failure = answers.find((answer) => answer.kind === "fatal");

    if (failure !== undefined && !isListed) {
      throw new EntityLookupError(failure.error.message);
    }

    const own = answers[this.choosable.findIndex((each) => each.resolved === resolved)];
    return own.kind === "answer" && own.hasEntity;
  }

  private requestAnswers(entity: EntityClass): readonly EntityResponse[] {
    const key = JSON.stringify(entity);
    const known = this.answers.get(key);

    if (known !== undefined) {
      return known;
    }

    const requests = this.choosable.map(({ resolved: { connection } }) => ({
      projectDir: this.projectDir,
      connection: toConnectionDescriptor(connection),
      plugins: listPluginEntries(connection),
      keepAlive: connection.keepAlive ?? true,
      entity,
    }));

    const answers = workers.hasEntity(requests);
    this.answers.set(key, answers);
    return answers;
  }
}

export class EntityLookupError extends Error {}
