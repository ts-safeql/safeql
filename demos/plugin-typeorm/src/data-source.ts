import { DataSource } from "typeorm";
import { Person } from "./person.entity";

export const dataSource = new DataSource({
  type: "postgres",
  url: process.env.DATABASE_URL,
  entities: [Person],
  migrations: ["migrations/*.ts"],
});
