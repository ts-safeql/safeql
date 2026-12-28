import { DataSource } from "typeorm";
import { dataSource as base } from "../data-source";
import Badge from "../entity/badge";

export const dataSource = new DataSource({ ...base.options, entities: [Badge] });
