import path from "path";
import { DataSource } from "typeorm";
import { CreateBilling1700000000000 } from "./migration";

export const dataSource = new DataSource({
  type: "postgres",
  entities: [path.join(__dirname, "*.entity.ts")],
  migrations: [CreateBilling1700000000000],
});
