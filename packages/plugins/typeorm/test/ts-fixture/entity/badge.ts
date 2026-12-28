import { Column, Entity, PrimaryGeneratedColumn } from "typeorm";

@Entity()
class Badge {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  title!: string;
}

export default Badge;
