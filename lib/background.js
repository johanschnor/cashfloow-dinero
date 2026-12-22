// Runs a slow load in the background, so a tool call never hangs until Claude gives up on it. A call waits up to
// `waitMs`; if the load is not done, it gets a message saying how far it is, and the next call picks up the same load.
import { tr } from "cashfloow/lib/i18n.js";

const seconds = () => { const n = Number(process.env.CASHFLOOW_WAIT_SECONDS); return Number.isFinite(n) && n > 0 ? n : 45; };

export class Background {
  /** load(progress) returns the result; progress is an object it may set { done, total, secondsLeft } on. */
  constructor(name, load, { ttlMs = 30 * 60 * 1000, waitMs = seconds() * 1000 } = {}) {
    Object.assign(this, { name, load, ttlMs, waitMs, running: null, hit: null, progress: {} });
  }

  async get() {
    if (this.hit && Date.now() - this.hit.at < this.ttlMs) return this.hit.value;
    if (!this.running) {
      this.progress = {};
      this.running = this.load(this.progress).then((value) => { this.hit = { at: Date.now(), value }; return value; })
        .finally(() => { this.running = null; });
      this.running.catch(() => {}); // reported by whichever call is waiting, or by the next one, which starts over
    }
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(this.message())), this.waitMs); });
    try { return await Promise.race([this.running, late]); } finally { clearTimeout(timer); }
  }

  message() {
    const { done, total, secondsLeft } = this.progress;
    const far = total ? tr(` ${done} af ${total} bilag er læst.`, ` ${done} of ${total} documents have been read.`) : "";
    const left = secondsLeft ? tr(` Der er omkring ${Math.max(1, Math.ceil(secondsLeft / 60))} min. tilbage.`, ` About ${Math.max(1, Math.ceil(secondsLeft / 60))} min left.`) : "";
    return tr(`Cashfloow henter stadig data fra ${this.name}.${far}${left} Det er ikke en fejl: hentningen fortsætter i baggrunden. Sig det til brugeren, og kald det samme værktøj igen om lidt.`,
      `Cashfloow is still reading data from ${this.name}.${far}${left} This is not an error: reading continues in the background. Tell the user, and call the same tool again shortly.`);
  }
}
