import { AsyncLocalStorage } from "async_hooks";
import { Socket } from "net";
import type * as TypeORM from "typeorm";
import type { PostgresDriver } from "typeorm/driver/postgres/PostgresDriver.js";

export class OfflineProject {
  private readonly online = new AsyncLocalStorage<true>();
  private readonly initialize: TypeORM.DataSource["initialize"];

  constructor({ DataSource }: typeof TypeORM) {
    this.initialize = DataSource.prototype.initialize;

    DataSource.prototype.initialize = async function () {
      return this;
    };

    this.blockConnections();
  }

  async connect(dataSource: TypeORM.DataSource): Promise<void> {
    const Client = this.createClient(dataSource.driver as PostgresDriver);
    dataSource.setOptions({ extra: { Client } });
    await this.initialize.call(dataSource);
  }

  private createClient({ postgres }: PostgresDriver) {
    const { online } = this;

    return class extends postgres.Client {
      connect(...args: unknown[]) {
        return online.run(true, () => super.connect(...args));
      }
    };
  }

  private blockConnections(): void {
    const { online } = this;
    const { connect } = Socket.prototype;

    Socket.prototype.connect = function (...args: unknown[]) {
      return online.getStore()
        ? Reflect.apply(connect, this, args)
        : this.destroy(new Error("SafeQL runs your data source and migration files offline"));
    };
  }
}
