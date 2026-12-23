const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const appRoot = path.resolve(__dirname, "..");

function getStandaloneContext(root = appRoot) {
  const appDirectoryName = path.basename(root);
  const standaloneBase = path.join(root, ".next", "standalone");
  return { appDirectoryName, appRoot: root, standaloneBase };
}

function findStandaloneServer(root = appRoot) {
  const { appDirectoryName, standaloneBase } = getStandaloneContext(root);
  const candidates = [
    path.join(standaloneBase, "apps", appDirectoryName, "server.js"),
    path.join(standaloneBase, appDirectoryName, "server.js"),
    path.join(standaloneBase, "server.js"),
  ];
  const directMatch = candidates.find((candidate) => fs.existsSync(candidate));
  if (directMatch) return directMatch;

  const matches = [];
  function visit(directory, depth) {
    if (depth > 3 || !fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(entryPath, depth + 1);
      } else if (entry.name === "server.js") {
        matches.push(entryPath);
      }
    }
  }

  visit(standaloneBase, 0);
  return matches[0] ?? candidates[0];
}

function assertBuilt(serverPath, exit = process.exit) {
  if (!fs.existsSync(serverPath)) {
    console.error("[local] standalone build is missing. Run `npm run build` before `npm run start`.");
    exit(1);
  }
}

function syncDirectory(source, target) {
  if (!fs.existsSync(source)) return;
  fs.rmSync(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(source, target, { recursive: true });
}

/**
 * The server runs inside .next/standalone, which the next build deletes. A relative database path
 * therefore has to be resolved against the app directory, where Prisma Migrate also looks for it.
 */
function resolveDatabaseUrl(databaseUrl, root = appRoot) {
  const url = databaseUrl?.trim();
  if (!url) throw new Error("DATABASE_URL is required, for example DATABASE_URL=file:./data/subboost.db");
  return url.startsWith("file:") ? `file:${path.resolve(root, url.slice("file:".length))}` : url;
}

function migrateDatabase(root = appRoot, run = execFileSync) {
  const prismaCli = require.resolve("prisma/build/index.js");
  run(process.execPath, [prismaCli, "migrate", "deploy", "--schema", "prisma/schema.prisma"], {
    cwd: root,
    stdio: "inherit",
  });
}

async function main() {
  const serverPath = findStandaloneServer();
  const standaloneRoot = path.dirname(serverPath);
  assertBuilt(serverPath);
  require("dotenv").config({ path: path.join(appRoot, ".env"), quiet: true });
  process.env.DATABASE_URL = resolveDatabaseUrl(process.env.DATABASE_URL);
  migrateDatabase();
  syncDirectory(path.join(appRoot, ".next", "static"), path.join(standaloneRoot, ".next", "static"));
  syncDirectory(path.join(appRoot, "public"), path.join(standaloneRoot, "public"));
  process.chdir(standaloneRoot);
  await import(pathToFileURL(serverPath).href);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = {
  assertBuilt,
  findStandaloneServer,
  getStandaloneContext,
  main,
  migrateDatabase,
  resolveDatabaseUrl,
  syncDirectory,
};
