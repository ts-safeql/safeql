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
  await prisma.user.createMany({
    data: [
      { name: "Alice", email: "alice@safeql.dev", createdAt: new Date("2021-01-01") },
      { name: "Bob", email: "bob@safeql.dev", createdAt: new Date("2021-01-02") },
      { name: "Charlie", email: "charlie@safeql.dev", createdAt: new Date("2021-01-03") },
    ],
  });

  await prisma.post.createMany({
    data: [
      { title: "Hello World", content: "Hello World", published: true, authorId: 1 },
      { title: "Foo Bar", content: "Foo Bar", published: true, authorId: 1 },
      { title: "Lorem Ipsum", content: "Lorem Ipsum", published: false, authorId: 2 },
    ],
  });

  console.log("✅ Seeded database");
}

main();
