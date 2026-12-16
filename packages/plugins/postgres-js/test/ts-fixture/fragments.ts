import postgres from "postgres";

const sql = postgres();

export const where = sql`WHERE id = ${1}`;
export const invalidWhere = sql`WHERE nonexistent = ${1}`;
