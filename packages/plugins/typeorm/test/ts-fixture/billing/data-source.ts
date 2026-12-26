import { DataSource } from "typeorm";
import { CreateBilling1700000000000 } from "./migration";

export const dataSource = new DataSource({
  type: "postgres",
  migrations: [CreateBilling1700000000000],
});
