# BI in 7 segments: plan for approval

**Nothing is built yet.** This is only the plan: which menu goes to which segment.
Every one of the 56 menus of today has exactly one place below. No page or data is deleted.

> The request named "Sales" twice, so there were 6 different names. The 11 money menus had no segment,
> so the 7th one here is **Finance**. Please confirm this.

## 1. The 7 segments

```mermaid
flowchart LR
  BI(["Argus BI<br/>56 menus"])
  BI --> MK["1. MARKETING<br/>1 menu + 6 from CRM + 3 from Retail Store"]
  BI --> SA["2. SALES<br/>13 menus"]
  BI --> OP["3. OPERATIONS<br/>17 menus"]
  BI --> FI["4. FINANCE<br/>11 menus"]
  BI --> HR["5. HR<br/>3 menus"]
  BI --> LE["6. LEGAL<br/>no menu today, new"]
  BI --> MG["7. MANAGEMENT<br/>9 menus"]
  BI -.-> CO["In every segment<br/>2 menus + AI assistants"]
  classDef mk fill:#fce7f3,stroke:#db2777,color:#500724
  classDef sa fill:#ffedd5,stroke:#ea580c,color:#431407
  classDef op fill:#dbeafe,stroke:#2563eb,color:#172554
  classDef fi fill:#dcfce7,stroke:#16a34a,color:#052e16
  classDef hr fill:#ede9fe,stroke:#7c3aed,color:#2e1065
  classDef le fill:#fef9c3,stroke:#ca8a04,color:#422006
  classDef mg fill:#e2e8f0,stroke:#475569,color:#0f172a
  class MK mk
  class SA sa
  class OP op
  class FI fi
  class HR hr
  class LE le
  class MG mg
```

## 2. How the work moves between the segments

```mermaid
flowchart LR
  MK["Marketing<br/>ads, posts, forms"] -->|new lead| SA["Sales<br/>quotation, sales order"]
  SA -->|sales order| OP["Operations<br/>buy, make, check, deliver"]
  OP -->|delivery challan| FI["Finance<br/>invoice, payment, ledger"]
  HR["HR<br/>people, attendance, salary"] -->|workers| OP
  HR -->|salary paid| FI
  LE["Legal<br/>terms, agreements"] -->|terms| SA
  FI --> MG["Management<br/>reports, goals, access"]
  SA --> MG
  OP --> MG
```

## 3. Each segment in detail

### 1. Marketing

```mermaid
flowchart LR
  S["MARKETING"]
  S --> A["Content"]
  A --> A1["Library"]
  A --> A2["Content Writer (from Retail Store)"]
  A --> A3["Product Media (from Retail Store)"]
  A --> A4["Categories (from Retail Store)"]
  S --> B["Ads and posts (from CRM)"]
  B --> B1["Campaign Manager"]
  B --> B2["Create Post"]
  S --> C["Getting leads (from CRM)"]
  C --> C1["Web Forms"]
  C --> C2["Automations"]
  C --> C3["Conversion Tracking"]
  C --> C4["Integrations"]
```

### 2. Sales

```mermaid
flowchart LR
  S["SALES"]
  S --> A["Orders"]
  A --> A1["Dashboard (sales pipeline)"]
  A --> A2["Quotations"]
  A --> A3["Sales Orders"]
  S --> B["Customers"]
  B --> B1["All Company Library"]
  B --> B2["Customer Roadmap"]
  S --> C["Leads and calls"]
  C --> C1["CRM"]
  C1 --> C11["Dashboard, My Day, Leads, Sales Pipeline, Products, Quotations"]
  C1 --> C12["Inbox, Follow-ups, Calendar, Notifications, Customer Portal"]
  C1 --> C13["Analytics and Reports, Call Reports, Team Management, Settings, Audit Log"]
  C --> C2["Tele CRM"]
  C --> C3["WhatsApp"]
  S --> D["Field and partners"]
  D --> D1["Site Visit Sales"]
  D --> D2["Partner & Online Sales"]
  S --> E["Online store"]
  E --> E1["Retail Store"]
  E --> E2["Retail Orders"]
  E --> E3["Digital Store"]
```

### 3. Operations

```mermaid
flowchart LR
  S["OPERATIONS"]
  S --> A["Product plan"]
  A --> A1["Products and Drawings"]
  A --> A2["Product Routing"]
  A --> A3["Product Roadmap"]
  S --> B["Production"]
  B --> B1["Production"]
  B --> B2["Scheduling Logs"]
  B --> B3["Machine Log"]
  B --> B4["Process Master"]
  B --> B5["Finished Goods"]
  S --> C["Purchase"]
  C --> C1["Suppliers"]
  C --> C2["Purchase Requisitions"]
  C --> C3["Purchase Orders"]
  C --> C4["Goods Receipt / GRN"]
  S --> D["Stock and delivery"]
  D --> D1["Inventory"]
  D --> D2["Stock Adjustment"]
  D --> D3["Delivery Challan"]
  S --> E["Quality and machines"]
  E --> E1["Quality"]
  E --> E2["Maintenance"]
```

### 4. Finance

```mermaid
flowchart LR
  S["FINANCE"]
  S --> A["Daily entries"]
  A --> A1["Commercial Invoices"]
  A --> A2["Bank Entry"]
  A --> A3["Petty Cash"]
  A --> A4["Money Flow"]
  S --> B["Accounts"]
  B --> B1["Ledger Statement"]
  B --> B2["Trial Balance"]
  B --> B3["Profit & Loss"]
  B --> B4["Balance Sheet"]
  B --> B5["Opening Balances"]
  S --> C["Costing"]
  C --> C1["Product Costing"]
  C --> C2["Material Cost"]
```

### 5. HR

```mermaid
flowchart LR
  S["HR"]
  S --> A["People"]
  A --> A1["Employee and User Management"]
  A --> A2["JD Build"]
  S --> B["AI Attendance"]
  B --> B1["Dashboard, Employee Details, Live Report"]
  B --> B2["Attendance Report, Manual Entry"]
  B --> B3["Payment Entry, Payslip Preview, Salary Report"]
  B --> B4["Company Profile (shifts, branches, geofence), Support & Help"]
```

### 6. Legal

BI has **no Legal menu today**. One page fits: Terms Library, which opens inside Quotations now.
The dotted boxes are **ideas for new pages**. Please say which ones you want.

```mermaid
flowchart LR
  S["LEGAL"]
  S --> A["Ready today"]
  A --> A1["Terms Library (stays in Quotations too)"]
  S -.-> B["New, only if you approve"]
  B -.-> B1["Agreements and Contracts"]
  B -.-> B2["Company Documents and Licences (GST, Udyam, ISO)"]
  B -.-> B3["Due Dates (renewals, GST and PF / ESI filing)"]
  B -.-> B4["Cases and Notices"]
  classDef neu stroke-dasharray:5 5,fill:#fefce8,stroke:#ca8a04,color:#422006
  class B,B1,B2,B3,B4 neu
```

### 7. Management

```mermaid
flowchart LR
  S["MANAGEMENT"]
  S --> A["Numbers"]
  A --> A1["Report"]
  A --> A2["Reports"]
  A2 --> A21["Production, Sales, Inventory, Machine Utilization, Profitability, Quality, Order Tracking, Pipeline"]
  S --> B["Planning"]
  B --> B1["Clarity"]
  B --> B2["Mind Map"]
  S --> C["Control"]
  C --> C1["Access Management"]
  C --> C2["Audit Logs"]
  C --> C3["Settings"]
  C --> C4["Mail Integration"]
  C --> C5["Support Receiver"]
```

### In every segment

**BI Chat**, **Support Raiser** and the AI assistants (Teaching, Guide, Co-worker, Assistant) are used by everybody,
so they show in all 7 segments.

## 4. All 56 menus: today and new

| Today's group | Menu | New segment |
|---|---|---|
| Overview | Dashboard | Sales |
| Overview | BI Chat | Every segment |
| Overview | Clarity | Management |
| Overview | Customer Roadmap | Sales |
| Overview | Product Roadmap | Operations |
| Overview | Product Routing | Operations |
| Overview | Mind Map | Management |
| Overview | Library | Marketing |
| Sales | Site Visit Sales | Sales |
| Sales | Partner & Online Sales | Sales |
| Sales | Quotations | Sales |
| Sales | Sales Orders | Sales |
| Sales | All Company Library | Sales |
| Sales | Tele CRM | Sales |
| Sales | WhatsApp | Sales |
| Sales | CRM | Sales (6 of its menus go to Marketing) |
| Production | Production | Operations |
| Production | Scheduling Logs | Operations |
| Production | Machine Log | Operations |
| Production | Process Master | Operations |
| Production | Finished Goods | Operations |
| Logistics | Delivery Challan | Operations |
| Finance | Money Flow | Finance |
| Finance | Commercial Invoices | Finance |
| Finance | Bank Entry | Finance |
| Finance | Petty Cash | Finance |
| Finance | Ledger Statement | Finance |
| Finance | Trial Balance | Finance |
| Finance | Profit & Loss | Finance |
| Finance | Balance Sheet | Finance |
| Finance | Opening Balances | Finance |
| Finance | Product Costing | Finance |
| Finance | Material Cost | Finance |
| Inventory & Purchasing | Inventory | Operations |
| Inventory & Purchasing | Stock Adjustment | Operations |
| Inventory & Purchasing | Digital Store | Sales |
| Inventory & Purchasing | Retail Orders | Sales |
| Inventory & Purchasing | Suppliers | Operations |
| Inventory & Purchasing | Purchase Requisitions | Operations |
| Inventory & Purchasing | Purchase Orders | Operations |
| Inventory & Purchasing | Goods Receipt / GRN | Operations |
| Inventory & Purchasing | Products and Drawings | Operations |
| Inventory & Purchasing | Quality | Operations |
| Inventory & Purchasing | Maintenance | Operations |
| Administration | Employee and User Management | HR |
| Administration | JD Build | HR |
| Administration | Access Management | Management |
| Administration | Settings | Management |
| Administration | Audit Logs | Management |
| Administration | Mail Integration | Management |
| Administration | Support Raiser | Every segment |
| Administration | Support Receiver | Management |
| Administration | Retail Store | Sales (3 of its menus go to Marketing) |
| Administration | AI Attendance | HR |
| Reports | Report | Management |
| Reports | Reports | Management |

## 5. Found while checking

- **Material Cost** and **Quality** open a "coming soon" page today. They keep their place in the plan; the pages behind them still have to be built.
- **Report** and **Reports** are two menus with nearly the same name. They could become one.
- Each person keeps the access they have now. A segment with nothing allowed for that person would be hidden.

## 6. Please decide

1. Is **Finance** the 7th segment?
2. Which new **Legal** pages do you want?
3. **Employee and User Management** also makes the logins. Is HR right for it, or Management?
4. **Product Costing** and **Material Cost**: Finance (as here) or Operations?
5. Should any other menu move?
