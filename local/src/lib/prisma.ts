import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "../generated/prisma";
import { requireEnv } from "./env";

type SqliteConnection = Awaited<ReturnType<PrismaBetterSqlite3["connect"]>>;

const CONNECTION_PRAGMAS = `
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  PRAGMA foreign_keys = ON;
`;

const globalForPrisma = globalThis as unknown as {
  localPrisma?: PrismaClient;
};

function resolveDatabasePath(): string {
  const url = requireEnv("DATABASE_URL");
  if (!url.startsWith("file:")) {
    // Leave the value out of the message: an old PostgreSQL URL contains a password.
    throw new Error("DATABASE_URL must be a SQLite file URL such as file:/data/subboost.db.");
  }
  // Prisma Migrate ignores URL parameters, so drop them here to open the same file.
  return url.slice("file:".length).split("?", 1)[0];
}

/**
 * All queries share one connection, and the adapter only makes transactions wait for each other.
 * Without this, a query from another request would run inside whichever transaction is open and be
 * lost if that transaction rolled back. A transaction callback must therefore only use the client
 * it is given: a query on the shared client would wait for the transaction it is part of.
 */
function isolateTransactions(connection: SqliteConnection): SqliteConnection {
  let lastTransaction = Promise.resolve();
  const startTransaction = connection.startTransaction.bind(connection);
  const queryRaw = connection.queryRaw.bind(connection);
  const executeRaw = connection.executeRaw.bind(connection);

  connection.startTransaction = async (isolationLevel) => {
    const previous = lastTransaction;
    let finish = () => {};
    lastTransaction = new Promise((resolve) => {
      finish = resolve;
    });
    await previous;
    try {
      const transaction = await startTransaction(isolationLevel);
      const commit = transaction.commit.bind(transaction);
      const rollback = transaction.rollback.bind(transaction);
      transaction.commit = () => commit().finally(finish);
      transaction.rollback = async () => {
        // Prisma sends no ROLLBACK after a failed COMMIT, which would leave the transaction open.
        // In every other case it has already sent one and this fails harmlessly.
        await transaction.executeRaw({ sql: "ROLLBACK", args: [], argTypes: [] }).catch(() => 0);
        await rollback().finally(finish);
      };
      return transaction;
    } catch (error) {
      finish();
      throw error;
    }
  };
  connection.queryRaw = async (query) => {
    await lastTransaction;
    return queryRaw(query);
  };
  connection.executeRaw = async (query) => {
    await lastTransaction;
    return executeRaw(query);
  };
  return connection;
}

// Nothing touches the disk until the first query, so `next build` can load this module.
const sqliteAdapter = {
  provider: "sqlite" as const,
  adapterName: "subboost-better-sqlite3",
  async connect(): Promise<SqliteConnection> {
    const databasePath = resolveDatabasePath();
    await mkdir(dirname(databasePath), { recursive: true });
    const connection = await new PrismaBetterSqlite3({ url: databasePath }).connect();
    await connection.executeScript(CONNECTION_PRAGMAS);
    // Closing merges the write-ahead log: once the app has stopped, the one file holds all data.
    process.once("exit", () => void connection.dispose());
    return isolateTransactions(connection);
  },
};

// One client per process in every environment. better-sqlite3 is synchronous, so a second connection
// waiting for the first one's write lock would block the event loop that has to release it.
export const prisma = (globalForPrisma.localPrisma ??= new PrismaClient({
  adapter: sqliteAdapter,
  log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
}));
