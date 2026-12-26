# Argus BI in ChatGPT (and Claude)

Argus BI can be added to ChatGPT as an app (an MCP connector), the same way Gmail or Google Drive is added.
People then ask ChatGPT about BI ("which invoices are overdue?", "show this week's enquiries") and tell it to
add, edit or delete records in BI, within their own menus and rights.

- **Address of the connector:** `https://with-cnc.vercel.app/api/mcp`
- **Sign-in:** each person signs in with their own BI login and presses **Allow** on BI's page `/oauth/consent`.
- **What ChatGPT may see:** only what that person sees in BI: their company, their menus (Access Management,
  Full off switches) and the database's own rules.
- **ChatGPT can read and write.** It adds with `insert_rows`, edits with `update_rows` and deletes with
  `delete_rows`, only within the signed-in person's menus and Create / Edit / Delete rights.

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

**Which ChatGPT plans:** OpenAI allows custom connections like this one only for ChatGPT **Business** and
**Enterprise / Edu** workspaces, on ChatGPT web (help.openai.com, "Connecting custom MCP servers in ChatGPT").
On Business, only the workspace **admin or owner** can add it. A **Free** account does not have the option.

1. Open **chatgpt.com/plugins** (left menu **Plugins**). In the workspace admin settings it may also be under
   **Apps → Create**.
2. Press **+**, then **Add custom MCP server**.
3. Name `Argus BI`, URL `https://with-cnc.vercel.app/api/mcp`, Authentication **OAuth**.
4. Tick **I understand and want to continue**, then **Create as a plugin**. ChatGPT opens BI: sign in, check the
   company shown, press **Allow**. ChatGPT then lists the 23 tools, including `list_companies`, `summarize_rows`, `create_enquiry`, `insert_rows`, `update_rows`
   and `delete_rows`. If it lists only the old 14 read tools, refresh or republish the plugin (or reconnect
   it), then start a new chat: ChatGPT is still using the old tool list and will wrongly say "read-only".
5. Admins publish it for the workspace (Admin console → Plugins → Manage Legacy Apps → Drafts → Publish).
   Members then switch it on under **Settings → Plugins**.
6. In a new chat, type **@**, pick **Argus BI** and ask, for example:
   - "Give me today's business summary from Argus BI."
   - "Which customers have invoices more than 30 days overdue?"
   - "Show open enquiries for ABC Engineering."
   - "Which raw materials are below minimum stock?"
   - "List the Leads CRM leads whose follow-up is due."
   - "Add a Schedule Log in Argus BI: Outstar Automation, Clamp Set, 23-12-2026, 9 AM to 2 PM, Actual Timeline."
   - "Edit that Schedule Log: change the end time to 3 PM."
   - "Delete that Schedule Log."

**In Claude:** **Settings → Connectors → Add custom connector**, with the same URL.

**Testing without ChatGPT:** run `npx @modelcontextprotocol/inspector@latest`, choose Streamable HTTP, and enter the
URL. The Inspector also signs in through BI.

## The menu tools (read-only)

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

## Data tools (every user, within their menus)

`server/mcp/dataTools.cjs`. They run as the signed-in person with their own token (never the secret key), so row-level
security keeps them inside their company.

- Each table belongs to BI menus (`TABLE_MENUS`). A person sees a table only when one of its menus is on for them, and
  adds / changes / deletes only with Create / Edit / Delete on that menu in Access Management. A menu inside a heading
  (crm-*, att-*, report-*) follows its heading until saved on its own; a heading off closes its menus.
- Tables of no menu (users, companies, settings, ...) and `call_function` are for Super Admins and Company Admins.
- Menus the Super Admin left out of the company are closed for everyone, admins included.

| Tool | What it does |
|---|---|
| `list_tables` | The tables of the person's menus, their columns, and what they may do in each |
| `query_rows` | Find rows: filters (eq, neq, gt, gte, lt, lte, like, ilike, is, in, contains) and/or a text search over all text columns |
| `list_companies` | The companies (tenants) of the BI system: a Super Admin gets all of them, a Company Admin only their own |
| `summarize_rows` | Count, total, average and group (per customer, per month, ...) over all matching rows, at most 20,000 |
| `create_enquiry` | Add a sales enquiry / lead with the next enquiry number |
| `insert_rows` | Add 1–50 rows |
| `update_rows` | Change rows matching the filters |
| `delete_rows` | Delete rows matching the filters (cannot be undone) |
| `call_function` | Run a BI database function (admins only) |

Supabase gives its list of tables (`GET /rest/v1/`) only to the secret key, which this connector never uses. So the columns
of a table are read from a few of its rows as the signed-in person, and `list_tables` offers the names in `TABLES`
(`dataTools.cjs`): add a new BI table there. `call_function` needs the exact function name.

Safeguards: add / change / delete / functions are marked as writing, so ChatGPT asks the person to confirm first. Change
and delete need filters, and more than 25 matching rows needs the exact `expected_count`. Tables and columns that hold
tokens, keys or passwords are never listed, read or written.

**Audit Log.** Every tool call (except `whoami` and `list_tables`) is written to Admin › Audit Logs › System & Security
under the person's name, category "AI app (ChatGPT)": what they looked at, added, changed, deleted or ran, refusals
("Not allowed") included. Needs `supabase/migrations/20270111000000_ai_app_audit.sql` (after 20261213000000_erp_audit_events.sql).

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
- The write tools are built: ChatGPT adds enquiries through `create_enquiry` and adds, edits and deletes other records through `insert_rows`, `update_rows` and `delete_rows`. ChatGPT may show its own approval prompt before a write runs. If ChatGPT ever says the
  connection is read-only, it is using an old cached tool list: refresh or republish the plugin (or
  reconnect it), then ask again in a new chat.
