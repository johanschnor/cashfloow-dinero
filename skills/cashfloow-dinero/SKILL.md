---
name: cashfloow-dinero
description: Analyse a Danish company's cash flow, receivables, suppliers and sales from its Dinero accounts with the Cashfloow for Dinero MCP server. Use when the user asks who owes money or pays late, whether the company will run out of cash, the cash forecast or risk, which invoices need a reminder, sales forecasts, duplicate invoices, or anything about their Dinero figures, in English or Danish (likviditet, debitorer, ubetalte fakturaer, moms). Also use when the user asks how to connect Dinero to Claude.
license: MIT
---

# Cashfloow for Dinero

A free, open-source (MIT) MCP server that turns Dinero accounting data into finished analyses: https://github.com/johanschnor/cashfloow-dinero

It runs on the user's own computer with their own access and only reads: it never changes anything in Dinero. Not affiliated with Dinero or Visma.

## Check that it is installed

If tools like `company_overview` or `virksomhedsoverblik` are available and accept the source `dinero`, it is connected. Go to "Answering".

If not, help the user install it (Node.js 18 or later):

- **Claude Desktop:** download [`cashfloow-dinero.mcpb`](https://github.com/johanschnor/cashfloow-dinero/releases/latest/download/cashfloow-dinero.mcpb), double-click it and fill in the fields.
- **Other MCP clients:** the command is `npx -y cashfloow-dinero`, with the settings below as environment variables.

The user needs Dinero Pro or Total, and creates the keys in Dinero under Integrationer → Se og opret API-nøgler → Personlig integration:

| Setting | Value |
|---|---|
| `DINERO_CLIENT_ID`, `DINERO_CLIENT_SECRET` | from the personal integration |
| `DINERO_API_KEY` | the organisation's API key |
| `DINERO_ORGANIZATION_ID` | only if the keys give access to several organisations |

The user enters the keys themselves in the settings. Never ask for them in the chat, and never write them into a file that could be committed. Sample data works without keys.

Tools and answers are in Danish. `CASHFLOOW_LANG=en` gives English.

## Answering

**Pick the source.** Every tool takes `source` (`kilde` in Danish): `"dinero"` for the user's own books, `"sample"` (`"eksempel"`) for a made-up company, which is the default. Use `"dinero"` when the user asks about their company, and say so clearly when an answer comes from sample data.

**Pick the tool:**

| Question | Tool (Danish name) |
|---|---|
| How is the business doing overall? | `company_overview` (`virksomhedsoverblik`) |
| Who is tying up our cash? | `customers_tying_up_cash` (`kunder_der_binder_penge`) |
| How does one customer pay? | `customer` (`kunde`) |
| Who should get a reminder? | `unpaid_invoices` (`ubetalte_fakturaer`) |
| Are customers getting slower to pay? | `payment_time_by_month` (`betalingstid_pr_maaned`) |
| Are we paying suppliers too early? | `suppliers` (`leverandoerer`) |
| Will we run out of money, and when? | `cash_forecast` (`likviditetsprognose`) |
| How big is that risk? | `cash_risk` (`likviditetsrisiko`) |
| What will we sell in the coming months? | `sales_forecast` (`salgsprognose`) |
| Anything odd, like duplicate invoices? | `anomalies` (`afvigelser`) |
| What do we sell, and what is in stock? | `inventory_overview` (`lageroverblik`) |
| What should we order now? | `reorder` (`genbestilling`) |
| One product | `product` (`vare`) |
| What was hidden from the AI? | `privacy` (`privatliv`) |

**Report honestly:**

- Give the finding first, then the figures behind it, in the currency the answer states.
- Pass on uncertainty, assumptions and notes. A customer is only "getting slower" when the tool says the trend is significant.
- The first load can take several minutes, because Dinero allows 60 requests a minute. Settled documents are then remembered in `~/.cashfloow/` (ids, dates and amounts, no names), so later loads are faster. `CASHFLOOW_CACHE=off` turns that off.
- Dinero has no stock levels or cost prices, so the product tools are based on sales alone.
- If a tool answers that data is still being read, that is not an error. Tell the user, and call it again shortly.
- The analyses are decision support, not financial advice. For credit, financing or large purchases, suggest checking the figures with an accountant.

## Privacy

Privacy mode is on by default. Private persons reach you as codes like `[[PERSON_1]]`; companies keep their names. Phone numbers, emails and addresses are never requested.

- Use the codes as they are. Calling `customer` with `[[PERSON_1]]` works, because it is resolved on the user's computer. Do not guess the name or invent codes.
- Whether a contact is a private person comes from Dinero's own mark, otherwise from the name, which can be wrong.
- A local log, `~/.cashfloow/audit.jsonl`, records when each tool was called and how many values were hidden, never the values. `CASHFLOOW_AUDIT_LOG=off` turns it off; a path moves it.

## What it does not do

It cannot send reminders, book anything or move money. To act on a finding, draft the text for the user to send themselves.
