// Remembers settled documents between runs, so only new and open ones are read from Dinero again.
// One file per organisation in ~/.cashfloow, readable by the user only. It holds document ids, dates, amounts and
// contact ids: no names, no texts and no keys. CASHFLOOW_CACHE=off turns it off; deleting the file is always safe.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const FORMAT = 1, MAX_AGE = 30 * 86400000; // read again after 30 days, in case something was corrected in Dinero

export class Cache {
  constructor(dir = process.env.CASHFLOOW_CACHE_DIR || path.join(os.homedir(), ".cashfloow")) {
    this.dir = /^off$/i.test((process.env.CASHFLOOW_CACHE || "").trim()) ? null : dir;
    this.data = {};
  }

  open(organizationId) {
    if (!this.dir) return;
    const file = path.join(this.dir, `dinero-${String(organizationId).replace(/\W/g, "")}.json`);
    if (file === this.file) return;
    this.file = file;
    try {
      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      this.data = saved.format === FORMAT ? saved.data : {};
    } catch { this.data = {}; } // no file yet, or a damaged one: start over
  }

  get(kind, id, version) {
    const hit = this.data[kind]?.[id];
    return hit && hit.version === version && Date.now() - hit.at < MAX_AGE ? hit.value : undefined;
  }

  set(kind, id, version, value) {
    (this.data[kind] ||= {})[id] = { version, at: Date.now(), value };
    this.changed = true;
  }

  save() {
    if (!this.file || !this.changed) return;
    try {
      fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ format: FORMAT, data: this.data }), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
      this.changed = false;
    } catch { /* a cache that cannot be written only costs time */ }
  }
}
