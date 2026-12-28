import { Column, Entity, PrimaryGeneratedColumn } from "typeorm";

@Entity()
export default class Badge {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  title!: string;
}
