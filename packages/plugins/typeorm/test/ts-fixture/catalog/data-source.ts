import { DataSource } from "typeorm";
import { CreateCatalog1700000000000 } from "./migration";
import { Team } from "./team.entity";

export const dataSource = new DataSource({
  type: "postgres",
  entities: [Team],
  migrations: [CreateCatalog1700000000000],
});
