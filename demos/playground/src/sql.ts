import postgres from "postgres";

export const sql = postgres({
  username: "postgres",
  password: "postgres",
  host: "localhost",
  port: 55432,
  database: "safeql_playground",
});
