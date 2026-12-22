// npm test: runs the tests when they are on this machine. They are kept out of the public repository,
// so a fresh clone has none.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), "test");
const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".test.mjs")) : [];
if (!files.length) console.log("The tests are not in the repository, so there is nothing to run here.");
for (const f of files) {
  const { status } = spawnSync(process.execPath, [path.join(dir, f)], { stdio: "inherit" });
  if (status) process.exit(status);
}
