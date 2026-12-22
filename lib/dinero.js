// Reads the data the analysis needs from the Dinero API, in the same shape as cashfloow/lib/economic.js.
// Auth: a "personal integration" the user creates in Dinero (client id, client secret and API key for one
// organisation; needs Dinero Pro or Total). Only GET requests are sent: nothing is ever written to Dinero.
// Docs: https://developer.dinero.dk/documentation/personal-integration/ and https://api.dinero.dk/openapi/index.html
//
// What shapes this file:
// - Payment dates are only on each document (/payments), and a personal integration may send 60 requests a minute.
//   So the first load takes minutes; what is settled is kept in a local cache (lib/cache.js) and not read again.
// - There is no list of purchases. They are found through the ledger entries and read one by one.
// - Accounts have no balance, so the bank balance and VAT owed are summed from the year's entries, which start
//   with the opening balances (primo).
// - Phone, email and addresses are never requested.
import { tr } from "cashfloow/lib/i18n.js";
import { settle, round2, countryName } from "./settle.js";

const API = () => (process.env.DINERO_API_URL || "https://api.dinero.dk").replace(/\/$/, "");
const AUTH = () => process.env.DINERO_AUTH_URL || "https://authz.dinero.dk/dineroapi/oauth/token";
const DAY = 86400000, PAGE = 1000, PARALLEL = 4;
const SALES_MONTHS = 36, PAYMENT_MONTHS = 14, LINE_MONTHS = 24, MAX_LINE_INVOICES = 1000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const day = (s) => (s ? String(s).slice(0, 10) : null);
const monthsAgo = (today, n) => iso(Date.parse(today) - n * 30.44 * DAY);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SALES_FIELDS = "Type,Number,Guid,ContactGuid,Date,PaymentDate,Currency,Status,TotalInclVatInDkk,TotalInclVat,UpdatedAt";

export class DineroError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export class DineroClient {
  constructor({ clientId, clientSecret, apiKey, organizationId, perMinute = Number(process.env.DINERO_PER_MINUTE) || 55 }) {
    Object.assign(this, { clientId, clientSecret, apiKey, organizationId, perMinute, token: null, sent: [] });
  }

  async login() {
    const ask = (scope) => fetch(AUTH(), {
      method: "POST",
      headers: { Authorization: "Basic " + Buffer.from(`${this.clientId}:${this.clientSecret}`).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "password", scope, username: this.apiKey, password: this.apiKey }),
    });
    // Reading is enough. Dinero's own example asks for "read write", so that is the fallback if "read" alone is refused.
    let res = await ask("read");
    if (res.status === 400) res = await ask("read write");
    if (!res.ok) throw new DineroError(tr(
      `Dinero afviste login (${res.status}). Tjek client id, client secret og API-nøgle under Integrationer → Se og opret API-nøgler → Personlig integration i Dinero.`,
      `Dinero rejected the login (${res.status}). Check the client id, client secret and API key under Integrationer → Se og opret API-nøgler → Personlig integration in Dinero.`), res.status);
    const t = await res.json();
    this.token = { value: t.access_token, until: Date.now() + Math.max(60, (t.expires_in || 3600) - 120) * 1000 };
  }

  // One login at a time, also when several requests find the token expired.
  async bearer() {
    if (!this.token || Date.now() > this.token.until) await (this.loggingIn ||= this.login().finally(() => { this.loggingIn = null; }));
    return this.token.value;
  }

  // Keeps under the rate limit: at most perMinute requests in any 60 seconds.
  async slot() {
    for (;;) {
      const now = Date.now();
      this.sent = this.sent.filter((at) => now - at < 60000);
      if (this.sent.length < this.perMinute) { this.sent.push(now); return; }
      await sleep(this.sent[0] + 60000 - now + 5);
    }
  }

  /** GET a path. allow404: return null when it does not exist. */
  async get(path, { allow404 = false } = {}) {
    for (let attempt = 0; ; attempt++) {
      const token = await this.bearer();
      await this.slot();
      const res = await fetch(API() + path, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
      if (res.ok) return res.json();
      await res.body?.cancel();
      if (res.status === 404 && allow404) return null;
      if (res.status === 401 && attempt === 0) { this.token = null; continue; }
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        const wait = Number(res.headers.get("retry-after")) || (res.status === 429 ? 30 : 2 ** attempt);
        await sleep(Math.min(wait, 60) * 1000);
        continue;
      }
      // The body can hold names and amounts, so it is left out of the message.
      if (res.status === 403) throw new DineroError(tr(
        "Dinero gav ikke adgang (403). API'et kræver Dinero Pro eller Total, og nøglerne skal høre til netop den virksomhed.",
        "Dinero denied access (403). The API needs Dinero Pro or Total, and the keys must belong to this organisation."), 403);
      throw new DineroError(tr(`Dinero svarede ${res.status} på ${where(path)}.`, `Dinero answered ${res.status} on ${where(path)}.`), res.status);
    }
  }

  org(path, opts) { return this.get(path.replace("{org}", encodeURIComponent(this.organizationId)), opts); }

  async all(path) {
    const out = [];
    for (let page = 0; page < 500; page++) {
      const data = await this.org(`${path}${path.includes("?") ? "&" : "?"}page=${page}&pageSize=${PAGE}`);
      const items = data.Collection || [];
      out.push(...items);
      if (items.length < PAGE) break;
    }
    return out;
  }

  // A personal integration belongs to one organisation, so its id is only needed if Dinero lists several.
  async organization() {
    const orgs = await this.get("/v1.1/organizations");
    const wanted = this.organizationId ? orgs.find((o) => String(o.Id) === String(this.organizationId)) : orgs.length === 1 ? orgs[0] : null;
    if (!wanted) {
      const ids = orgs.map((o) => `${o.Name} (${o.Id})`).join(", ") || tr("ingen", "none");
      throw new DineroError(tr(`Angiv Dineros firma-ID (DINERO_ORGANIZATION_ID). Nøglerne giver adgang til: ${ids}.`,
        `Set the Dinero organisation ID (DINERO_ORGANIZATION_ID). The keys give access to: ${ids}.`));
    }
    this.organizationId = wanted.Id;
    return wanted;
  }
}

// The path without ids, for messages.
const where = (path) => path.split("?")[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "…");

// Runs fn over the items a few at a time and keeps `progress` up to date.
async function each(items, fn, { client, progress, afterBatch }) {
  progress.done = 0;
  for (let i = 0; i < items.length; i += PARALLEL) {
    await Promise.all(items.slice(i, i + PARALLEL).map(fn));
    progress.done = Math.min(items.length, i + PARALLEL);
    progress.secondsLeft = ((items.length - progress.done) * (progress.callsEach || 1)) / client.perMinute * 60;
    if (afterBatch && i % (PARALLEL * 10) === 0) afterBatch();
  }
}

const isDraft = (s) => /draft/i.test(s || "");
const isPaid = (s) => /^(over)?paid$/i.test(s || "");
// Exchange rates are given per 100 units (DKK = 100).
const inDkk = (p) => Math.abs(Number(p.Amount || 0)) * (p.ExchangeRate ? Number(p.ExchangeRate) / 100 : 1);
// A payment made with another document (a credit note) moves no money.
const toPayment = (p) => ({ date: day(p.PaymentDate), amount: round2(inDkk(p)), cash: !p.RelatedVoucherId });

async function loadEntries(client, today, from) {
  const years = (await client.org("/v1/{org}/accountingyears")).map((y) => ({ from: day(y.FromDate), to: day(y.ToDate) }))
    .filter((y) => y.from && y.from <= today).sort((a, b) => (a.from < b.from ? 1 : -1));
  if (!years.length) return { current: [], entries: [] };
  const read = (y, primo) => client.org(`/v1/{org}/entries?fromDate=${y.from}&toDate=${y.to}&includePrimo=${primo}`);
  const current = (await read(years[0], true)).filter((e) => !/ultimo/i.test(e.Type || "") && day(e.Date) <= today);
  const entries = current.filter((e) => !/primo/i.test(e.Type || ""));
  for (const y of years.slice(1).filter((y) => y.to >= from)) entries.push(...(await read(y, false)).filter((e) => !/primo|ultimo/i.test(e.Type || "")));
  return { current, entries };
}

/** cache: from lib/cache.js. progress: { done, total, secondsLeft }, updated while loading. */
export async function loadFromDinero(client, { cache, progress = {}, today = iso(Date.now()) } = {}) {
  const org = await client.organization();
  cache?.open(client.organizationId);
  const paymentsFrom = monthsAgo(today, PAYMENT_MONTHS);

  const [contacts, recent, stillOpen, deposits, accounts, ledger] = await Promise.all([
    client.all("/v2/{org}/contacts?fields=Name,ContactGuid,IsPerson,CountryKey,VatNumber"),
    client.all(`/v1/{org}/sales?startDate=${monthsAgo(today, SALES_MONTHS)}&endDate=${today}&statusFilter=Booked,Paid,OverPaid,Overdue&fields=${SALES_FIELDS}`),
    client.all(`/v1/{org}/sales?statusFilter=Booked,Overdue&fields=${SALES_FIELDS}`),
    client.org("/v1/{org}/accounts/deposit?fields=AccountNumber,Name,IsHidden"),
    client.org("/v1/{org}/accounts/entry?fields=AccountNumber,Name,Category"),
    loadEntries(client, today, paymentsFrom),
  ]);
  const sales = [...new Map([...recent, ...stillOpen].filter((s) => !isDraft(s.Status)).map((s) => [s.Guid, s])).values()];
  const isCredit = (s) => /credit/i.test(s.Type || "");
  const salesGuids = new Set(sales.map((s) => s.Guid));

  // Which documents must be read one by one: invoices that are open or recent, and recent purchases.
  const invoicesToRead = sales.filter((s) => !isCredit(s) && (!isPaid(s.Status) || day(s.Date) >= paymentsFrom));
  const byVoucher = new Map();
  for (const e of ledger.entries) {
    const key = e.VoucherGuid || `${e.VoucherType}|${e.VoucherNumber}|${day(e.Date)}`;
    if (!byVoucher.has(key)) byVoucher.set(key, []);
    byVoucher.get(key).push(e);
  }
  let candidates = [...byVoucher].filter(([, es]) => es[0].VoucherGuid && !salesGuids.has(es[0].VoucherGuid) && es.some((e) => day(e.Date) >= paymentsFrom));
  const named = candidates.filter(([, es]) => /purchase|køb/i.test(es[0].VoucherType || ""));
  if (named.length) candidates = named; // otherwise ask about every voucher; the wrong ones answer 404

  const saved = (kind, id, version) => cache?.get(kind, id, version);
  const invoiceVersion = (s) => s.UpdatedAt || "";
  const purchaseVersion = (es) => `${es.length}|${round2(es.reduce((x, e) => x + Math.abs(e.Amount || 0), 0))}`;
  const jobs = [
    ...invoicesToRead.filter((s) => !saved("sales", s.Guid, invoiceVersion(s))).map((s) => ({ kind: "sale", s })),
    ...candidates.filter(([id, es]) => !saved("purchases", id, purchaseVersion(es))).map(([id, es]) => ({ kind: "purchase", id, es })),
  ];
  const fresh = new Map();
  progress.total = jobs.length;
  progress.callsEach = jobs.length ? jobs.reduce((n, j) => n + (j.kind === "sale" ? 1 : 2), 0) / jobs.length : 1;
  await each(jobs, async (j) => {
    if (j.kind === "sale") {
      const r = await client.org(`/v2/{org}/invoices/${j.s.Guid}/payments`);
      const value = { payments: (r.Payments || []).map(toPayment), remaining: Number(r.RemainingAmount || 0) };
      fresh.set(j.s.Guid, value);
      if (isPaid(j.s.Status)) cache?.set("sales", j.s.Guid, invoiceVersion(j.s), value);
      return;
    }
    const v = await client.org(`/v1/{org}/vouchers/purchase/${j.id}`, { allow404: true });
    if (!v || isDraft(v.Status) || /cash|kontant/i.test(v.PurchaseType || "") || !v.ContactGuid) {
      fresh.set(j.id, { skip: true });
      cache?.set("purchases", j.id, purchaseVersion(j.es), { skip: true });
      return;
    }
    const pays = (await client.org(`/v1/{org}/purchase-vouchers/${j.id}/payments`, { allow404: true })) || [];
    const total = (v.VoucherTotals || []).find((x) => /^total$/i.test(x.Type || ""))?.Total
      ?? (v.Lines || []).reduce((s, l) => s + Number(l.AmountInclVatValue || 0), 0);
    const value = { contact: v.ContactGuid, date: day(v.VoucherDate), due: day(v.PaymentDate) || day(v.VoucherDate), total: round2(Math.abs(Number(total))),
      paid: isPaid(v.Status), payments: pays.map(toPayment) };
    fresh.set(j.id, value);
    if (value.paid) cache?.set("purchases", j.id, purchaseVersion(j.es), value);
  }, { client, progress, afterBatch: () => cache?.save() });
  cache?.save();

  // ---------------- Customers ----------------
  const invoices = [], entries = [], usedNumbers = new Set();
  for (const s of sales) {
    const amount = round2(Math.abs(Number(s.TotalInclVatInDkk || 0)));
    if (isCredit(s)) {
      invoices.push({ number: tr(`Kreditnota ${s.Number}`, `Credit note ${s.Number}`), date: day(s.Date), dueDate: day(s.Date), amount: -amount, remainder: 0, customer: s.ContactGuid });
      continue;
    }
    const info = fresh.get(s.Guid) || saved("sales", s.Guid, invoiceVersion(s));
    const rate = Number(s.TotalInclVat) ? Math.abs(Number(s.TotalInclVatInDkk) / Number(s.TotalInclVat)) : 1;
    const open = isPaid(s.Status) ? 0 : info ? Math.max(0, round2(info.remaining * rate)) : amount;
    const number = usedNumbers.has(s.Number) ? `${s.Number} (${day(s.Date)})` : s.Number;
    usedNumbers.add(s.Number);
    invoices.push({ number, date: day(s.Date), dueDate: day(s.PaymentDate) || day(s.Date), amount, remainder: open, customer: s.ContactGuid });
    for (const p of settle(amount, open, info?.payments || [])) entries.push({ type: "customerPayment", date: p.date, amount: p.amount, customer: s.ContactGuid, invoiceNumber: number });
  }

  // ---------------- Suppliers ----------------
  const supplierIds = new Set(), purchaseIds = new Set(), paidOut = new Map();
  let undated = 0;
  for (const [id, es] of candidates) {
    const p = fresh.get(id) || saved("purchases", id, purchaseVersion(es));
    if (!p || p.skip || !(p.total > 0)) continue;
    const money = p.payments.reduce((s, x) => s + x.amount, 0);
    const open = p.paid ? 0 : Math.max(0, round2(p.total - money));
    let pays = settle(p.total, open, p.payments);
    if (!pays.length && open <= 0.01) {
      if (p.payments.length) continue; // set off against credit notes only: no purchase in the end
      pays = [{ date: p.due, amount: p.total }]; // paid, but Dinero gives no payment: assume the due date
      undated++;
    }
    supplierIds.add(p.contact);
    purchaseIds.add(id);
    entries.push({ type: "supplierInvoice", date: p.date, dueDate: p.due, amount: -p.total, remainder: -open, supplier: p.contact, bill: id });
    for (const x of pays) entries.push({ type: "supplierPayment", date: x.date, amount: x.amount, supplier: p.contact, bill: id });
    for (const x of p.payments.filter((x) => x.cash)) paidOut.set(`${x.date}|${x.amount}`, (paidOut.get(`${x.date}|${x.amount}`) || 0) + 1);
  }

  // ---------------- Bank, VAT and other costs ----------------
  const balance = new Map();
  for (const e of ledger.current) balance.set(e.AccountNumber, (balance.get(e.AccountNumber) || 0) + Number(e.Amount || 0));
  const bal = (no) => round2(balance.get(no) || 0);
  const bank = deposits.filter((a) => !a.IsHidden || Math.abs(bal(a.AccountNumber)) > 0.01);
  const vat = accounts.filter((a) => /vat ?due|moms/i.test(a.Category || ""));
  const bankNos = new Set(deposits.map((a) => a.AccountNumber)), vatNos = new Set(vat.map((a) => a.AccountNumber));
  const account = (a, role) => ({ number: a.AccountNumber, name: a.Name, type: "status", role, balance: bal(a.AccountNumber) });
  // Money leaving the bank for anything but supplier bills and VAT (salaries, rent, card purchases). Counted per
  // voucher, so a transfer between two of the company's own accounts comes to zero.
  for (const [id, es] of byVoucher) {
    const onBank = es.filter((e) => bankNos.has(e.AccountNumber));
    const out = -round2(onBank.reduce((s, e) => s + Number(e.Amount || 0), 0));
    if (out <= 0.01 || purchaseIds.has(id)) continue;
    const toVat = round2(es.filter((e) => vatNos.has(e.AccountNumber)).reduce((s, e) => s + Number(e.Amount || 0), 0));
    if (toVat >= out - 1) continue; // a VAT payment; the forecast has VAT on its own line
    const date = day(onBank[0].Date), key = `${date}|${out}`;
    if (paidOut.get(key)) { paidOut.set(key, paidOut.get(key) - 1); continue; }
    entries.push({ type: "financeVoucher", date, amount: -out, account: onBank[0].AccountNumber });
  }

  const party = (c) => ({ number: c.ContactGuid, name: c.Name, country: countryName(c.CountryKey), cvr: c.VatNumber || null,
    // Dinero's own mark for a private person. Without it, the name decides (a sole trader is often named after the owner).
    ...(c.IsPerson ? { isPerson: true } : {}) });
  const customerIds = new Set(sales.map((s) => s.ContactGuid));
  const notes = [];
  if (undated) notes.push(tr(`${undated} betalte købsbilag har ingen betalingsdato i Dinero; forfaldsdatoen er brugt.`, `${undated} paid purchases have no payment date in Dinero; the due date is used.`));

  const data = {
    company: org.Name || "Dinero", source: "Dinero", sourceName: "Dinero", currency: "DKK", country: "DK", supplierPaymentsLinked: true,
    invoices, entries, notes,
    customers: contacts.filter((c) => customerIds.has(c.ContactGuid)).map(party),
    suppliers: contacts.filter((c) => supplierIds.has(c.ContactGuid)).map(party),
    accounts: [...bank.map((a) => account(a, "bank")), ...vat.map((a) => account(a, "vat"))],
  };
  Object.defineProperty(data, "_sales", { value: sales.filter((s) => !isCredit(s)) }); // for the invoice lines below
  return data;
}

/** Products and invoice lines. Dinero has no list of lines, so every invoice is read; only done for an inventory tool. */
export async function loadInventoryFromDinero(client, sales, { cache, progress = {}, today = iso(Date.now()) } = {}) {
  // Dinero returns ProductGuid by default but does not list it among the fields to choose from. If asking for it is
  // refused or ignored, the default answer is used: the name and guid, without number and price.
  let products = await client.all("/v1/{org}/products?fields=Name,ProductGuid,ProductNumber,BaseAmountValue").catch((e) => { if (e.status !== 400) throw e; return null; });
  if (!products || products.some((p) => !p.ProductGuid)) {
    products = (await client.all("/v1/{org}/products")).map((p) => ({ Name: p.Name ?? p.name, ProductGuid: p.ProductGuid ?? p.productGuid }));
  }
  const from = monthsAgo(today, LINE_MONTHS);
  let recent = sales.filter((s) => day(s.Date) >= from).sort((a, b) => (day(a.Date) < day(b.Date) ? 1 : -1));
  const notes = [tr("Dinero har ingen lagerbeholdning og ingen kostpriser, så analysen bygger på salget alene.",
    "Dinero has no stock levels and no cost prices, so the analysis is based on sales alone.")];
  if (recent.length > MAX_LINE_INVOICES) {
    recent = recent.slice(0, MAX_LINE_INVOICES);
    notes.push(tr(`Kun de seneste ${MAX_LINE_INVOICES} fakturaer er læst (fra ${day(recent.at(-1).Date)}).`, `Only the latest ${MAX_LINE_INVOICES} invoices were read (from ${day(recent.at(-1).Date)}).`));
  }
  const linesOf = new Map();
  const missing = recent.filter((s) => { const hit = cache?.get("lines", s.Guid, s.UpdatedAt || ""); if (hit) linesOf.set(s.Guid, hit); return !hit; });
  progress.total = missing.length;
  await each(missing, async (s) => {
    const inv = await client.org(`/v1/{org}/invoices/${s.Guid}`);
    const lines = (inv.ProductLines || []).filter((l) => l.ProductGuid && Number(l.Quantity)).map((l) => [l.ProductGuid, Number(l.Quantity), Number(l.TotalAmount ?? l.BaseAmountValue * l.Quantity) / Number(l.Quantity)]);
    linesOf.set(s.Guid, lines);
    cache?.set("lines", s.Guid, s.UpdatedAt || "", lines);
  }, { client, progress, afterBatch: () => cache?.save() });
  cache?.save();

  const numberOf = new Map(products.map((p) => [p.ProductGuid, String(p.ProductNumber || p.Name)]));
  const lines = [];
  for (const s of recent) {
    const rate = Number(s.TotalInclVat) ? Math.abs(Number(s.TotalInclVatInDkk) / Number(s.TotalInclVat)) : 1;
    for (const [guid, quantity, price] of linesOf.get(s.Guid) || []) {
      if (!numberOf.has(guid)) continue; // a deleted product
      lines.push({ date: day(s.Date), invoice: s.Number, customer: s.ContactGuid, product: numberOf.get(guid), quantity, unitNetPrice: round2(price * rate), unitCostPrice: 0 });
    }
  }
  return {
    sourceName: "Dinero", hasStock: false, notes, lines,
    products: products.map((p) => ({ number: numberOf.get(p.ProductGuid), name: p.Name, group: null, costPrice: 0, salesPrice: Number(p.BaseAmountValue || 0),
      barred: false, inventoryEnabled: false, inventory: null })),
  };
}
