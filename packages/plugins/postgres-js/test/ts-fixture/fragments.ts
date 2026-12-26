import postgres from "postgres";

const sql = postgres();

export const where = sql`WHERE id = ${1}`;
export const invalidWhere = sql`WHERE nonexistent = ${1}`;

declare const isNamed: boolean;
declare const hasMail: boolean;
export const nameColumn = isNamed ? sql`, name` : sql``;
export const mailColumn = hasMail ? sql`, email` : sql``;
export const invalidColumn = hasMail ? sql`, mail` : sql``;
