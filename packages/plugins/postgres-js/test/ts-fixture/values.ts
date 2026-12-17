import postgres from "postgres";

const sql = postgres();

export const one = sql.typed(1, 23);
export const none = sql.typed(null as number | null, 23);
