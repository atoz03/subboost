import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma";

type GlobalWithPrisma = { localPrisma?: PrismaClient };

const globalWithPrisma = globalThis as GlobalWithPrisma;

let root: string;

async function loadPrisma(): Promise<PrismaClient> {
  vi.resetModules();
  return (await import("./prisma")).prisma;
}

describe("local SQLite client", () => {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "subboost-sqlite-"));
    delete globalWithPrisma.localPrisma;
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", `file:${join(root, "data", "nested", "subboost.db")}`);
  });

  afterEach(async () => {
    await globalWithPrisma.localPrisma?.$disconnect();
    delete globalWithPrisma.localPrisma;
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it("creates the missing data directory on the first query, not on import", async () => {
    const prisma = await loadPrisma();
    expect(existsSync(join(root, "data"))).toBe(false);

    await prisma.$queryRaw`SELECT 1`;

    expect(existsSync(join(root, "data", "nested", "subboost.db"))).toBe(true);
  });

  it("opens the database in WAL mode with a busy timeout and enforced foreign keys", async () => {
    const prisma = await loadPrisma();

    await expect(prisma.$queryRawUnsafe("PRAGMA journal_mode")).resolves.toEqual([{ journal_mode: "wal" }]);
    await expect(prisma.$queryRawUnsafe("PRAGMA busy_timeout")).resolves.toEqual([{ timeout: BigInt(5000) }]);
    await expect(prisma.$queryRawUnsafe("PRAGMA foreign_keys")).resolves.toEqual([{ foreign_keys: BigInt(1) }]);
  });

  it("leaves all data in the database file when the process exits", async () => {
    const otherListeners = process.listeners("exit");
    const databasePath = join(root, "data", "nested", "subboost.db");
    const prisma = await loadPrisma();
    await prisma.$executeRaw`CREATE TABLE "Note" ("text" TEXT)`;
    expect(existsSync(`${databasePath}-wal`)).toBe(true);

    for (const listener of process.listeners("exit")) {
      if (!otherListeners.includes(listener)) listener.call(process, 0);
    }

    expect(existsSync(`${databasePath}-wal`)).toBe(false);
  });

  it("ignores URL parameters, like Prisma Migrate does", async () => {
    vi.stubEnv("DATABASE_URL", ` file:${join(root, "app.db")}?connection_limit=1 `);
    const prisma = await loadPrisma();

    await prisma.$queryRaw`SELECT 1`;

    expect(existsSync(join(root, "app.db"))).toBe(true);
  });

  it("rejects a PostgreSQL URL without printing its password", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubEnv("DATABASE_URL", "postgresql://subboost:secret-password@db.example/subboost");
    const prisma = await loadPrisma();

    const error = await prisma.$queryRaw`SELECT 1`.then(
      () => null,
      (reason: Error) => reason
    );

    expect(error?.message).toContain("DATABASE_URL must be a SQLite file URL");
    expect(error?.message).not.toContain("secret-password");
  });

  it("requires DATABASE_URL outside development", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubEnv("DATABASE_URL", "  ");
    const prisma = await loadPrisma();

    await expect(prisma.$queryRaw`SELECT 1`).rejects.toThrow("DATABASE_URL is required");
  });

  it.each(["production", "development"])("shares one client per process in %s", async (nodeEnv) => {
    vi.stubEnv("NODE_ENV", nodeEnv);

    expect(await loadPrisma()).toBe(await loadPrisma());
  });

  it("keeps a query from another request out of an open transaction", async () => {
    const prisma = await loadPrisma();
    await prisma.$executeRaw`CREATE TABLE "Entry" ("name" TEXT NOT NULL)`;
    let otherWrite!: Promise<number>;
    let otherRead!: Promise<unknown>;

    const transaction = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT INTO "Entry" ("name") VALUES ('rolled back')`;
      otherRead = prisma.$queryRaw`SELECT "name" FROM "Entry"`.then((rows) => rows);
      otherWrite = prisma.$executeRaw`INSERT INTO "Entry" ("name") VALUES ('other request')`.then((count) => count);
      await new Promise((resolve) => setTimeout(resolve, 20));
      throw new Error("roll back");
    });

    await expect(transaction).rejects.toThrow("roll back");
    await expect(otherRead).resolves.toEqual([]);
    await expect(otherWrite).resolves.toBe(1);
    await expect(prisma.$queryRaw`SELECT "name" FROM "Entry"`).resolves.toEqual([{ name: "other request" }]);
  });

  it("keeps working after a transaction fails to commit", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const prisma = await loadPrisma();
    await prisma.$executeRaw`CREATE TABLE "Parent" ("id" INTEGER PRIMARY KEY)`;
    await prisma.$executeRaw`
      CREATE TABLE "Child" ("parentId" INTEGER REFERENCES "Parent"("id") DEFERRABLE INITIALLY DEFERRED)
    `;

    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`INSERT INTO "Child" ("parentId") VALUES (1)`;
      })
    ).rejects.toThrow();

    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT INTO "Parent" ("id") VALUES (2)`;
    });
    await expect(prisma.$queryRaw`SELECT "id" FROM "Parent"`).resolves.toEqual([{ id: 2 }]);
    await expect(prisma.$queryRaw`SELECT "parentId" FROM "Child"`).resolves.toEqual([]);
  });
});
