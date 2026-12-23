import "dotenv/config";
import { defineConfig } from "prisma/config";

const datasourceUrl = process.env.DATABASE_URL?.trim() || "file:./data/subboost-dev.db";

// Without this check Prisma reports an old PostgreSQL URL as an unreachable server.
// The message leaves the value out because such a URL contains a password.
if (!datasourceUrl.startsWith("file:")) {
  throw new Error(
    "DATABASE_URL must be a SQLite file URL such as file:/data/subboost.db. SubBoost no longer supports PostgreSQL."
  );
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url: datasourceUrl,
  },
});
