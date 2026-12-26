import { Entity, PrimaryColumn } from "typeorm";

@Entity()
export class AuditEntry {
  @PrimaryColumn("int")
  id!: number;
}
