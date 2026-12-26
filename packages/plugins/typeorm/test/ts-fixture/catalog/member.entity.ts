import { Entity, PrimaryColumn } from "typeorm";

@Entity()
export class Member {
  @PrimaryColumn("int")
  id!: number;
}
