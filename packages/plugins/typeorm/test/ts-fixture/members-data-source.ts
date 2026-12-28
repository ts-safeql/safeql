import { DataSource } from "typeorm";
import { dataSource as base } from "./data-source";
import { Member } from "./entity/member";
import { Team } from "./entity/team";

export const dataSource = new DataSource({ ...base.options, entities: [Member, Team] });
