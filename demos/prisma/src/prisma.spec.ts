import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createPrismaClient } from "./client";

const prisma = createPrismaClient();

after(() => prisma.$disconnect());

test("should return the same user ID as findMany", async () => {
  // ACT
  const ids = await prisma.$queryRaw<{ id: number }[]>`SELECT id FROM "User" LIMIT 1`;
  const expected = await prisma.user.findMany({ select: { id: true }, take: 1 });

  // ASSERT
  assert.deepEqual(ids, expected);
});

test("should return the same users as findMany", async () => {
  // ACT
  const users = await prisma.$queryRaw<
    { id: number; createdAt: Date; email: string; name: string | null }[]
  >`SELECT * FROM "User"`;

  const expected = await prisma.user.findMany();

  // ASSERT
  assert.deepEqual(users, expected);
});
