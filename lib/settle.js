// Turns what has been paid on one invoice or bill into the payments Cashfloow's analysis expects.
export const round2 = (x) => Math.round(x * 100) / 100;

/**
 * amount: the document's total in the company's currency (positive). open: what is still unpaid.
 * payments: [{ date, amount, cash }], amounts positive; cash is false for a credit note set off against it.
 *
 * - Nothing but credit notes: no payments. The document was cancelled, so it says nothing about payment habits.
 * - Settled: the payments are scaled to add up to the document. Exchange differences, cash discounts and
 *   reminder fees would otherwise leave a settled document looking a little short of paid.
 */
export function settle(amount, open, payments) {
  const pays = payments.filter((p) => p.date && p.amount > 0.005).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!pays.some((p) => p.cash)) return [];
  const sum = pays.reduce((s, p) => s + p.amount, 0);
  const factor = open <= 0.01 ? amount / sum : 1;
  const out = pays.map((p) => ({ date: p.date, amount: round2(p.amount * factor) }));
  if (factor !== 1) out.at(-1).amount = round2(out.at(-1).amount + amount - out.reduce((s, p) => s + p.amount, 0));
  return out;
}

/** Country name in English from a two-letter code, as Cashfloow's analysis expects. */
export const countryName = (() => {
  try {
    const names = new Intl.DisplayNames(["en"], { type: "region" });
    return (code) => { try { return code ? names.of(String(code).trim().toUpperCase()) : ""; } catch { return String(code); } };
  } catch { return (code) => code || ""; }
})();
