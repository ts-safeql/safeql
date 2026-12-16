import dotenv from "dotenv";
import pg from "pg";

const DATABASE_NAME = "safeql_vercel";
const SERVER_URL = "postgres://postgres:postgres@localhost:55432/postgres";

async function main() {
  // 1. Drop the database if exists
  console.log("Dropping database if exists...");
  const admin = new pg.Client({ connectionString: SERVER_URL });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${DATABASE_NAME} WITH (FORCE)`);

  // 2. Create a new database
  console.log("Creating database...");
  await admin.query(`CREATE DATABASE ${DATABASE_NAME}`);
  await admin.end();

  // 3. Connect to the database
  console.log("Connecting to database...");
  dotenv.config({ path: ".env.development.local" });
  const client = new pg.Client({ connectionString: process.env.POSTGRES_URL });
  await client.connect();

  // 4. Create tables
  console.log("Creating tables...");
  await client.query(`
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
  await client.end();
}

main();
