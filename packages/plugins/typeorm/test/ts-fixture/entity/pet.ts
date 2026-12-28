import { Entity, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import type { Member } from "./member";

@Entity()
export class Pet {
  @PrimaryGeneratedColumn()
  id!: number;

  @ManyToOne("Owner")
  owner!: Member;
}
