import type { SelectQueryBuilder } from "typeorm";
import type { Member } from "./entity/member";

export const isOlder = (age: number) => (qb: SelectQueryBuilder<Member>) => {
  qb.setParameters({ age });
  return `${qb.alias}.age > :age`;
};
