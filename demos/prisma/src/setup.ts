import type { createPrismaClient } from "./client";
import { $ } from "zx";

async function main() {
  await $`pnpm prisma generate`;
  await $`pnpm prisma migrate deploy`;

  const { createPrismaClient } = await import("./client");
  const prisma = createPrismaClient();

  try {
    const users = await prisma.user.count();

    if (users === 0) {
      await seed(prisma);
    }
  } finally {
    await prisma.$disconnect();
  }
}

async function seed(prisma: ReturnType<typeof createPrismaClient>) {
  await prisma.$transaction([
    prisma.user.create({
      data: {
        name: "Alice",
        email: "alice@safeql.dev",
        createdAt: new Date("2021-01-01"),
        Post: {
          create: [
            { title: "Hello World", content: "Hello World", published: true },
            { title: "Foo Bar", content: "Foo Bar", published: true },
          ],
        },
      },
    }),
    prisma.user.create({
      data: {
        name: "Bob",
        email: "bob@safeql.dev",
        createdAt: new Date("2021-01-02"),
        Post: { create: { title: "Lorem Ipsum", content: "Lorem Ipsum", published: false } },
      },
    }),
    prisma.user.create({
      data: {
        name: "Charlie",
        email: "charlie@safeql.dev",
        createdAt: new Date("2021-01-03"),
      },
    }),
  ]);

  console.log("✅ Seeded database");
}

main();
