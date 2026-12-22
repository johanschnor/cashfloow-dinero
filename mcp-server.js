#!/usr/bin/env node
// Cashfloow for Dinero: the Cashfloow analyses (open source, npm package "cashfloow") on data from Dinero.
// Free, runs locally over stdio with the user's own keys, and only reads. Privacy mode is on unless it is turned off.
//   cashfloow-dinero            the MCP server
//   cashfloow-dinero --check    test the keys from a terminal: what could be read, as counts and totals
// NOTE: stdout is the MCP channel, so nothing but --check may write to it.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "cashfloow/lib/tools.js";
import { analyze } from "cashfloow/lib/analyze.js";
import { loadSample } from "cashfloow/lib/sample.js";
import { tr } from "cashfloow/lib/i18n.js";
import { DineroClient, loadFromDinero, loadInventoryFromDinero } from "./lib/dinero.js";
import { Background } from "./lib/background.js";
import { Cache } from "./lib/cache.js";

const VERSION = "1.0.0";
// An extension field left blank arrives as an unfilled "${user_config...}" placeholder.
const env = (name) => { const v = (process.env[name] || "").trim(); return v.startsWith("${") ? "" : v; };
if (!env("CASHFLOOW_PRIVACY")) process.env.CASHFLOOW_PRIVACY = "on";

export const DINERO_SOURCE = { id: "dinero", en: "dinero", name: "Dinero",
  da: "live regnskabsdata fra Dinero (kræver egne nøgler fra Dinero Pro eller Total)",
  enDesc: "live accounting data from Dinero (needs your own keys from Dinero Pro or Total)" };

// CASHFLOOW_TODAY (YYYY-MM-DD) fixes "today" for the tests; normally the real date.
const today = () => (/^\d{4}-\d{2}-\d{2}$/.test(process.env.CASHFLOOW_TODAY || "") ? process.env.CASHFLOOW_TODAY : new Date().toISOString().slice(0, 10));
const cache = new Cache();
let client;
function connect() {
  const keys = { clientId: env("DINERO_CLIENT_ID"), clientSecret: env("DINERO_CLIENT_SECRET"), apiKey: env("DINERO_API_KEY"), organizationId: env("DINERO_ORGANIZATION_ID") };
  if (!keys.clientId || !keys.clientSecret || !keys.apiKey) throw new Error(tr(
    "Nøglerne til Dinero mangler. Lav dem i Dinero under Integrationer → Se og opret API-nøgler → Personlig integration, og indsæt client id, client secret og API-nøgle i Cashfloows indstillinger (ikke i chatten). Eksempeldata virker uden nøgler.",
    "The Dinero keys are missing. Create them in Dinero under Integrationer → Se og opret API-nøgler → Personlig integration, and enter the client id, client secret and API key in Cashfloow's settings (not in the chat). Sample data works without keys."));
  return (client ||= new DineroClient(keys));
}

const live = new Background("Dinero", async (progress) => {
  const data = await loadFromDinero(connect(), { cache, progress, today: today() });
  const result = analyze(data, today());
  if (data.notes.length) result.asOfNote = [result.asOfNote, ...data.notes].filter(Boolean).join(" ");
  Object.defineProperty(result, "_data", { value: data }); // kept for the forecast, not serialised
  return result;
});
const inventory = new Background("Dinero", async (progress) => loadInventoryFromDinero(connect(), (await live.get())._data._sales, { cache, progress, today: today() }));

let sample;
function getSample() {
  const day = today();
  if (sample?.day !== day) {
    const data = loadSample(new Date(day + "T00:00:00Z"));
    const result = analyze(data, day);
    Object.defineProperty(result, "_data", { value: data });
    sample = { day, result };
  }
  return sample.result;
}

if (process.argv.includes("--check")) {
  try {
    live.waitMs = 2 ** 31 - 1;
    console.log(tr("Læser fra Dinero. Første gang kan det tage nogle minutter …", "Reading from Dinero. The first time can take a few minutes …"));
    const tick = setInterval(() => live.progress.total && console.log(`  ${live.progress.done}/${live.progress.total}`), 15000);
    const a = await live.get().finally(() => clearInterval(tick));
    const d = a._data, n = (type) => d.entries.filter((e) => e.type === type).length;
    console.log(JSON.stringify({ company: d.company, asOf: a.asOf, invoices: d.invoices.length, customerPayments: n("customerPayment"), outstanding: a.receivables.outstanding,
      bills: n("supplierInvoice"), supplierPayments: n("supplierPayment"), unpaidBills: a.payables.open, otherBankPayments: n("financeVoucher"), accounts: d.accounts, notes: d.notes }, null, 2));
  } catch (e) { console.error(e.message); process.exitCode = 1; }
} else {
  const server = createServer({
    getAnalysis: async (kilde = "eksempel") => (kilde === "dinero" ? live.get() : getSample()),
    loadInventory: () => inventory.get(),
    sources: [DINERO_SOURCE], info: { name: "cashfloow-dinero", version: VERSION },
    instructions: {
      da: "Første hentning fra Dinero kan tage flere minutter, fordi Dinero kun tillader 60 kald i minuttet. Svarer et værktøj, at data stadig hentes, så sig det til brugeren og kald det igen lidt efter. Bed aldrig brugeren om at skrive nøgler i chatten.",
      en: "The first load from Dinero can take several minutes, because Dinero only allows 60 requests a minute. If a tool answers that data is still being read, tell the user and call it again a little later. Never ask the user to type keys in the chat.",
    },
  });
  await server.connect(new StdioServerTransport());
}
