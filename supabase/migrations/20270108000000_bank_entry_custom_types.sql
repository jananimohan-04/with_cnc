-- Bank Entry: a transaction can carry any type from "Manage Types" (CUSTOMER, SUPPLIER, SALARY, EB BILL ...).
--
-- cnc_bank_transactions.kind only allowed Receipt / Payment / Contra / Cash Receipt / Cash Payment, so changing a
-- row's type in Bank Entry (Edit transaction, the Type column, imported statements) was refused by the database.
-- The direction (IN / OUT), amounts, journals and reports do not depend on these words. Only the "Cash Entries"
-- list filter looks for kind 'Cash...': a cash row given another type leaves that filter (it stays in All, Receipts
-- or Payments).
--
-- Run once in the Supabase SQL editor. Safe to run again.

alter table public.cnc_bank_transactions drop constraint if exists cnc_bank_transactions_kind_check;
-- still never empty
alter table public.cnc_bank_transactions drop constraint if exists cnc_bank_transactions_kind_not_blank;
alter table public.cnc_bank_transactions add constraint cnc_bank_transactions_kind_not_blank check (length(btrim(kind)) > 0) not valid;
