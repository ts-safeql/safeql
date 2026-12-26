import { Entity, PrimaryColumn } from "typeorm";

@Entity()
export class Invoice {
  @PrimaryColumn("int")
  id!: number;
}
