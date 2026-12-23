import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../src/generated/prisma";

/** Runs the real services against a real SQLite file created by the real migrations. */

const localRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const prismaCli = createRequire(import.meta.url).resolve("prisma/build/index.js");
const root = mkdtempSync(join(tmpdir(), "subboost-runtime-"));
const databaseUrl = `file:${join(root, "data", "subboost.db")}`;
const password = "correct-horse-battery";

function runPrisma(...args: string[]) {
  return execFileSync(process.execPath, [prismaCli, ...args], {
    cwd: localRoot,
    encoding: "utf8",
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function node(name: string) {
  return { name, type: "ss", server: "node.example.com", port: 443, cipher: "aes-128-gcm", password: "secret" };
}

describe("SQLite runtime", () => {
  let prisma: PrismaClient;
  let users: typeof import("../src/lib/local-user-service");
  let subscriptions: typeof import("../src/lib/subscription-service");
  let ownerId: string;

  beforeAll(async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", databaseUrl);
    vi.stubEnv("ENCRYPTION_KEY", "sqlite-runtime-test-encryption-key-0001");
    vi.stubEnv("APP_URL", "http://127.0.0.1:3001");
    runPrisma("migrate", "deploy", "--schema", "prisma/schema.prisma");
    ({ prisma } = await import("../src/lib/prisma"));
    users = await import("../src/lib/local-user-service");
    subscriptions = await import("../src/lib/subscription-service");
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    delete (globalThis as { localPrisma?: unknown }).localPrisma;
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it("ships migrations that match the schema and can be applied again", () => {
    expect(runPrisma("migrate", "deploy", "--schema", "prisma/schema.prisma")).toContain("No pending migrations");
    // Exits with an error code when the migrated database and the schema differ.
    runPrisma("migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code");
  }, 60_000);

  it("creates one initial account when two setup requests race", async () => {
    const setups = await Promise.allSettled(
      ["first", "second"].map((username) =>
        users.createInitialAdmin({ username, password, passwordConfirm: password })
      )
    );

    expect(setups.map((setup) => setup.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(setups.find((setup) => setup.status === "rejected")?.reason.message).toContain("系统已初始化");
    const [owner, ...others] = await users.listLocalUsers();
    expect(others).toEqual([]);
    ownerId = owner.id;
  });

  it("reports a duplicate username the way the user routes expect", async () => {
    await users.createLocalUser({ username: "bob", password, passwordConfirm: password });
    await expect(users.createLocalUser({ username: "bob", password, passwordConfirm: password })).rejects.toThrow(
      "Unique constraint"
    );
  });

  it("serves a subscription, keeps its version while it is only read, and updates it on save", async () => {
    const created = await subscriptions.createSubscription(ownerId, { name: "Main", nodes: [node("HK 01")] });

    const served = await subscriptions.generateSubscriptionYaml(created.token);
    expect(served?.yaml).toContain("HK 01");
    const afterRead = await prisma.subscription.findUniqueOrThrow({ where: { id: created.id } });
    expect(afterRead.lastAccessedAt).toBeInstanceOf(Date);
    expect(afterRead.updatedAt.toISOString()).toBe(created.updatedAt);

    await subscriptions.updateSubscription(ownerId, created.id, { nodes: [node("JP 01")] });
    const updated = await subscriptions.generateSubscriptionYaml(created.token);
    expect(updated?.yaml).toContain("JP 01");
    expect(updated?.yaml).not.toContain("HK 01");
  });

  it("does not record an access over a newer save", async () => {
    const created = await subscriptions.createSubscription(ownerId, { name: "Racing", nodes: [node("Old")] });
    const findUnique = prisma.subscription.findUnique.bind(prisma.subscription);
    const spy = vi.spyOn(prisma.subscription, "findUnique").mockImplementationOnce((async (args: never) => {
      const row = await findUnique(args);
      await subscriptions.updateSubscription(ownerId, created.id, { nodes: [node("New")] });
      return row;
    }) as never);

    await subscriptions.generateSubscriptionYaml(created.token);
    spy.mockRestore();

    await expect(subscriptions.generateSubscriptionYaml(created.token)).resolves.toMatchObject({
      yaml: expect.stringContaining("New"),
    });
  });

  it("runs the automatic update and stores its state", async () => {
    const { runLocalSubscriptionAutoUpdateCron } = await import("../src/lib/auto-update-service");
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const created = await subscriptions.createSubscription(ownerId, {
      name: "Automatic",
      nodes: [node("SG 01")],
      autoUpdateInterval: 3600,
    });

    const summary = await runLocalSubscriptionAutoUpdateCron(new Date(Date.now() + 2 * 3600 * 1000));

    expect(summary.results).toMatchObject({ total: 1, updated: 1, failed: 0 });
    const row = await prisma.subscription.findUniqueOrThrow({
      where: { id: created.id },
      include: { autoUpdateState: true },
    });
    expect(row.lastUpdatedAt).toBeInstanceOf(Date);
    expect(row.autoUpdateState).toMatchObject({ externalFailureCount: 0, lastAttemptedAt: expect.any(Date) });
  });

  it("gives a job lease to one owner at a time and hands it over once expired", async () => {
    const { acquireLocalJobLease, releaseLocalJobLease, renewLocalJobLease } = await import("../src/lib/job-lease");
    const now = new Date("2026-12-22T00:00:00.000Z");
    const at = (milliseconds: number) => new Date(now.getTime() + milliseconds);
    const acquire = (time: Date) => acquireLocalJobLease({ name: "test-job", leaseMs: 1000, now: time });

    const first = await acquire(now);
    expect(first?.expiresAt).toEqual(at(1000));
    await expect(acquire(at(999))).resolves.toBeNull();
    await expect(renewLocalJobLease(first!, 1000, at(500))).resolves.toBe(true);
    await expect(acquire(at(1499))).resolves.toBeNull();

    const second = await acquire(at(1500));
    expect(second).not.toBeNull();
    await expect(renewLocalJobLease(first!, 1000, at(1501))).resolves.toBe(false);
    await releaseLocalJobLease(first!);
    await expect(acquire(at(1501))).resolves.toBeNull();
    await releaseLocalJobLease(second!);
    await expect(acquire(at(1501))).resolves.not.toBeNull();
  });

  it("deletes the subscriptions, update states and sessions of a deleted account", async () => {
    await prisma.localSession.create({ data: { tokenHash: "hash", ownerId, expiresAt: new Date() } });
    expect(await prisma.subscription.count()).toBeGreaterThan(0);

    await prisma.localAdmin.delete({ where: { id: ownerId } });

    expect(await prisma.subscription.count()).toBe(0);
    expect(await prisma.subscriptionAutoUpdateState.count()).toBe(0);
    expect(await prisma.localSession.count()).toBe(0);
  });
});
