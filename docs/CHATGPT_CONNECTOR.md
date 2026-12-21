# Argus BI in ChatGPT (and Claude)

Argus BI can be added to ChatGPT as an app (an MCP connector), the same way Gmail or Google Drive is added.
People then ask ChatGPT about BI ("which invoices are overdue?", "show this week's enquiries") and ChatGPT reads
the answer from BI.

- **Address of the connector:** `https://with-cnc.vercel.app/api/mcp`
- **Sign-in:** each person signs in with their own BI login and presses **Allow** on BI's page `/oauth/consent`.
- **What ChatGPT may see:** only what that person sees in BI: their company, their menus (Access Management,
  Full off switches) and the database's own rules.
- **Version 1 only reads.** Nothing in BI can be created, changed or deleted from ChatGPT.

## One-time setup in Supabase (the project owner)

1. Supabase dashboard → **Authentication → OAuth Server**: switch **OAuth 2.1 server** on.
2. On the same page, set **Authorization Path** to `/oauth/consent`.
3. On the same page, switch on **Dynamic client registration**, so ChatGPT can register itself.
4. **Authentication → URL Configuration**: the **Site URL** must be `https://with-cnc.vercel.app`, the address of
   BI. Supabase sends people to Site URL + Authorization Path.
5. Recommended: **Project Settings → JWT Keys**: use the new asymmetric signing keys (RS256 or ES256) if the project
   still uses the old shared secret.

No SQL is needed, and no new Vercel variable. The connector uses the existing `SUPABASE_URL` /
`VITE_SUPABASE_URL` and the publishable (anon) key.

## Adding it in ChatGPT

ChatGPT's menu names change from time to time. At the time of writing:

1. ChatGPT → **Settings → Apps & Connectors**. Under **Advanced settings**, switch on **Developer mode**.
   On Business / Enterprise plans, the workspace admin does this.
2. **Create** (add a custom connector):
   - Name: `Argus BI`
   - MCP server URL: `https://with-cnc.vercel.app/api/mcp`
   - Authentication: **OAuth**
3. ChatGPT opens BI. Sign in, check the company shown, press **Allow**.
4. In a chat, choose the Argus BI app (the **+** menu / Developer mode) and ask, for example:
   - "Give me today's business summary from Argus BI."
   - "Which customers have invoices more than 30 days overdue?"
   - "Show open enquiries for ABC Engineering."
   - "Which raw materials are below minimum stock?"
   - "List the Leads CRM leads whose follow-up is due."

In Claude: **Settings → Connectors → Add custom connector**, with the same URL.

## The tools (all read-only)

| Tool | What it reads | Needs the BI right |
|---|---|---|
| `whoami` | Who is signed in, role, company, menus they may view | — |
| `business_summary` | This month's enquiries, quotations, orders; invoiced / received / outstanding / overdue; low stock; open and late work orders; Leads CRM pipeline | each part its own menu |
| `list_enquiries`, `list_quotations`, `list_sales_orders`, `list_deliveries` | Sales pipeline documents, with search, status, open only and dates | Enquiries / Quotations / Sales Orders / DC (or Sales Pipeline) |
| `list_invoices` | Invoices with amount, received, balance, days past due; unpaid only or overdue only | Invoices |
| `list_customers` | All Company Library | All Company Library |
| `list_stock` | Raw material stock, low only | Inventory |
| `list_purchase_orders` | Purchase orders | Purchase Orders |
| `list_work_orders`, `list_job_cards` | Production | Production / Scheduling / Machine Log |
| `list_leads` | Leads CRM leads (stage, source, salesperson, follow-up due) | CRM |
| `list_calls` | SIM calls and Tele CRM calls of the last days | Calls / Tele CRM |

A person without the right gets "You do not have the right to view … in Argus BI".
Deactivated people, and people whose company is switched off, get nothing.

## How it works (for developers)

- `server/mcp/routes.cjs`: the MCP server (Streamable HTTP, stateless JSON answers) at `POST /api/mcp`. It is mounted
  in `server/retail_backend/server.cjs` before the Retail Store's own steps.
- Without a valid token it answers `401` with `WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource/api/mcp"`.
  That file names Supabase Auth (`<SUPABASE_URL>/auth/v1`) as the sign-in server. `vercel.json` sends `/.well-known/oauth-*`
  to the BI server.
- Each call creates a Supabase client with the person's own access token, so row-level security applies. Menu
  rights come from `erp_get_permissions`, `erp_get_session` and `erp_get_disabled_modules`, using the same rules as
  `effectiveMatrix` in `src/config/permissions.ts`.
- `src/pages/oauth/OAuthConsent.tsx`: the consent page. If the person must sign in first, the request is kept in
  `sessionStorage` and reopened after the Google sign-in.
- Next step (not built yet): tools that write (create an enquiry, add a follow-up, move a stage). Each would ask
  for confirmation in ChatGPT before saving.
