import type {
  ChooseConnectionParams,
  PluginConnection,
  SafeQLPlugin,
} from "@ts-safeql/plugin-utils";
import { TsTypeFactsResolver } from "../adapters/typefacts-ts";
import type { ResolvedConnection } from "./check-sql.rule";

type PluginConfig = Record<string, unknown>;

type Choosable = Readonly<{
  resolved: ResolvedConnection;
  pluginConnection: PluginConnection<PluginConfig>;
}>;

export class ConnectionChooser {
  private readonly plugin: SafeQLPlugin | undefined;
  private readonly choosable: readonly Choosable[];

  constructor(private readonly connections: readonly ResolvedConnection[]) {
    this.plugin = connections
      .flatMap(({ plugins }) => plugins.plugins)
      .find(({ chooseConnection }) => chooseConnection !== undefined);

    this.choosable = connections.flatMap((resolved) => this.toChoosable(resolved));
  }

  listConnections(node: ChooseConnectionParams<PluginConfig>["node"]) {
    const [first] = this.choosable;

    if (this.choosable.length < 2 || !(first.resolved.facts instanceof TsTypeFactsResolver)) {
      return this.connections;
    }

    const choice = this.plugin?.chooseConnection?.({
      node,
      context: first.resolved.facts.contexts.buildTargetContext(node),
      connections: this.choosable.map(({ pluginConnection }) => pluginConnection),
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
    };

    return [{ resolved, pluginConnection }];
  }
}
