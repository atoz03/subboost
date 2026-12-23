import { json } from "@local/lib/http";
import { prisma } from "@local/lib/prisma";

export async function GET() {
  try {
    // A bare SELECT 1 never reads the SQLite file, so it would also pass on an empty database.
    await prisma.$queryRaw`SELECT 1 FROM "LocalAdmin" LIMIT 1`;
    return json({ ok: true, database: "ready" });
  } catch {
    return json({ ok: false, database: "unavailable" }, 503);
  }
}
