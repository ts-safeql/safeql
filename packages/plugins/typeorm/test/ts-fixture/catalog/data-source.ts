import { DataSource } from "typeorm";
import { Member } from "./member.entity";
import { CreateCatalog1700000000000 } from "./migration";
import { Team } from "./team.entity";

export const dataSource = new DataSource({
  type: "postgres",
  entities: [Member, Team],
  migrations: [CreateCatalog1700000000000],
});
