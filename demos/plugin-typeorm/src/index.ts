import { dataSource } from "./data-source";

export function findMember(id: number) {
  return dataSource.query<{ id: number; first_name: string; last_name: string | null }[]>(
    "SELECT id, first_name, last_name FROM member WHERE id = $1",
    [id],
  );
}

export function renameMember(id: number, firstName: string) {
  return dataSource.manager.sql<[{ id: number }[], number]>`
    UPDATE member SET first_name = ${firstName} WHERE id = ${id} RETURNING id
  `;
}

export async function countMembers() {
  const queryRunner = dataSource.createQueryRunner();

  try {
    return await queryRunner.sql<{ count: string }[]>`SELECT count(*) FROM member`;
  } finally {
    await queryRunner.release();
  }
}

/* eslint-disable @ts-safeql/check-sql */

export function findUnknownColumn(id: number) {
  return dataSource.query<{ nickname: string }[]>("SELECT nickname FROM member WHERE id = $1", [
    id,
  ]);
}

export function findByWrongValue(id: number) {
  return dataSource.query<{ id: number }[]>("SELECT id FROM member WHERE first_name = $1", [id]);
}

/* eslint-enable @ts-safeql/check-sql */
