import { Column, Entity, PrimaryGeneratedColumn } from "typeorm";

export class Address {
  @Column()
  city!: string;

  @Column()
  zip!: string;

  format(): string {
    return `${this.city} ${this.zip}`;
  }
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
