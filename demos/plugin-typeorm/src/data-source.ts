import { DataSource } from "typeorm";
import { CreateMember1700000000000 } from "./migrations/1700000000000-create-member";

export const dataSource = new DataSource({
  type: "postgres",
  url: "postgres://postgres:postgres@localhost:55432/safeql_plugin_typeorm",
  migrations: [CreateMember1700000000000],
});
