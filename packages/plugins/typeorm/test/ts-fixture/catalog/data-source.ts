import { DataSource } from "typeorm";
import { CreateCatalog1700000000000 } from "./migration";

export const dataSource = new DataSource({
  type: "postgres",
  migrations: [CreateCatalog1700000000000],
});
