// Imports a profile document into a user's memory.
// Usage: npm run import-profile -- <user-id> <path-to-profile.md>
// Keep profile files in server/private/, which git ignores.
import "dotenv/config";
import { readFile } from "node:fs/promises";
import { extractMemories } from "../src/extract.js";

const [userId, file] = process.argv.slice(2);
if (!userId || !file) {
  console.error("Usage: npm run import-profile -- <user-id> <path-to-profile.md>");
  process.exit(1);
}

const text = await readFile(file, "utf8");
console.log(`Importing ${text.length} characters for user ${userId}. This takes a minute or two...`);
const ops = await extractMemories(userId, text, "profile_import");
const counts = ops.reduce<Record<string, number>>((acc, op) => ({ ...acc, [op.action]: (acc[op.action] ?? 0) + 1 }), {});
console.log("Done:", counts);
