import fs from "fs";
import postgres from "postgres";

const DATABASE_NAME = "safeql_playground";
const SERVER_URL = "postgres://postgres:postgres@localhost:55432/postgres";
const DATABASE_URL = `postgres://postgres:postgres@localhost:55432/${DATABASE_NAME}`;

async function main() {
  // 1. Drop the database if exists
  console.log("Dropping database if exists...");
  const admin = postgres(SERVER_URL);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${DATABASE_NAME} WITH (FORCE)`);

  // 2. Create a new database
  console.log("Creating database...");
  await admin.unsafe(`CREATE DATABASE ${DATABASE_NAME}`);
  await admin.end();

  // 3. Connect to the database
  console.log("Connecting to database...");
  const sql = postgres(DATABASE_URL);

  // 4. Create tables
  console.log("Creating tables...");

  try {
    const migrationFiles = fs.readdirSync("./migrations").sort();

    for (const migrationFile of migrationFiles) {
      console.log(`Running migration ${migrationFile}...`);
      const sqlContent = fs.readFileSync(`./migrations/${migrationFile}`, "utf-8");
      await sql.unsafe(sqlContent);
    }

    await sql.unsafe(`
      CREATE TABLE person (
          id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
          name VARCHAR(255) NOT NULL
      );

      CREATE TABLE starship (
          id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
          name VARCHAR(255) NOT NULL,
          captain_id INTEGER REFERENCES person(id)
      );
    `);

    console.log("✅ Done!");
  } finally {
    await sql.end();
  }
}

main();
