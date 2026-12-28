import { Entity, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import Badge from "./badge";

@Entity()
export class Pet {
  @PrimaryGeneratedColumn()
  id!: number;

  @ManyToOne("Owner")
  owner!: object;

  @ManyToOne(() => Badge)
  badge!: Badge;
}
