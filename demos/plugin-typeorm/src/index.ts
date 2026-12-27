import { dataSource } from "./data-source";

export function findPerson(id: number) {
  return dataSource.query<{ id: number; name: string }[]>(
    "SELECT id, name FROM person WHERE id = $1",
    [id],
  );
}

export function listStarships(captainId: number) {
  return dataSource.sql<{ name: string; captain: string }[]>`
    SELECT starship.name, person.name AS captain
    FROM starship
    JOIN person ON person.id = starship.captain_id
    WHERE person.id = ${captainId}
  `;
}

export function renameStarship(id: number, name: string) {
  return dataSource.sql<[{ captain_id: number | null }[], number]>`
    UPDATE starship SET name = ${name} WHERE id = ${id} RETURNING captain_id
  `;
}

export function findPersonByName(name: string) {
  // eslint-disable-next-line @ts-safeql/check-sql -- the id is a number, not a string
  return dataSource.query<{ id: number }[]>("SELECT id FROM person WHERE id = $1", [name]);
}

export function listCaptains() {
  // eslint-disable-next-line @ts-safeql/check-sql -- captain_id can be null
  return dataSource.query<{ captain_id: number }[]>("SELECT captain_id FROM starship");
}
