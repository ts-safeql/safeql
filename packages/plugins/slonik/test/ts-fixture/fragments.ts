import { sql } from "slonik";

export const where = sql.fragment`WHERE id = 1`;
export const invalidWhere = sql.fragment`WHERE nonexistent = 1`;
