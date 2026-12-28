import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import { Team } from "./team";

export class Location {
  @Column("int")
  latitude!: number;

  @Column("int")
  longitude!: number;
}

export class Address {
  @Column()
  city!: string;

  @Column(() => Location)
  location!: Location;

  @ManyToOne(() => Team)
  @JoinColumn({ name: "owner_id" })
  owner!: Team;
}

@Entity()
export class Place {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  title!: string;

  @Column(() => Address)
  address!: Address;

  @Column()
  teamId!: number;

  @ManyToOne(() => Team)
  @JoinColumn({ name: "team_id" })
  team!: Team;
}
