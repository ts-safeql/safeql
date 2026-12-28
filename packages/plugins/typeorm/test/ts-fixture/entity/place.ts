import { Column, Entity, PrimaryGeneratedColumn } from "typeorm";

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
}

@Entity()
export class Place {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  title!: string;

  @Column(() => Address)
  address!: Address;
}
