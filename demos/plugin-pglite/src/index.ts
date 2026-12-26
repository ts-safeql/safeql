import postgres from "postgres";

const sql = postgres();

export function findMember(email: string) {
  return sql<{ id: number; bio: string | null }[]>`
    SELECT id, bio FROM member WHERE email = ${email}
  `;
}
