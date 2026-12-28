import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";
import { Team } from "./team";

@Entity()
export class Member {
  @PrimaryGeneratedColumn("identity", { generatedIdentity: "ALWAYS" })
  id!: number;

  @Column()
  firstName!: string;

  @Column("text", {
    nullable: true,
    transformer: { from: (value: string) => value, to: (value: string) => value.trim() },
  })
  nickname!: string | null;

  @Column({ default: 0 })
  visits!: number;

  @Column({ type: "text", generatedType: "STORED", asExpression: "left(first_name, 1)" })
  initial!: string;

  @CreateDateColumn()
  joinedAt!: Date;

  @ManyToOne(() => Team, (team) => team.members)
  @JoinColumn({ name: "team_id" })
  team!: Team;
}
