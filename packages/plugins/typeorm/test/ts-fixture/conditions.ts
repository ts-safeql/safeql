import type { SelectQueryBuilder } from "typeorm";
import type { Member } from "./entity/member";

declare const isNamed: boolean;

export const aliasOf = () => (isNamed ? "a" : "b");

export const isOlder = (age: number) => (qb: SelectQueryBuilder<Member>) => {
  qb.setParameters({ age });
  return `${qb.alias}.age > :age`;
};
