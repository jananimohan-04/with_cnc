-- =====================================================================================
-- Delivery challan straight from Inventory > Finished Goods.
-- A challan line can now name the stock item it was taken from. Saving the challan takes
-- the quantity out of that item; changing the quantity adjusts it; deleting, cancelling or
-- returning the challan puts it back. More than the stock on hand is refused.
-- Challans that do not name a stock item work exactly as before. No existing row is changed.
--
-- Run in Supabase > SQL Editor. Safe to run more than once.
-- =====================================================================================
begin;

alter table public.cnc_deliveries add column if not exists stock_item_kind text;
alter table public.cnc_deliveries add column if not exists stock_item_id text;

create or replace function public.erp_stock_from_delivery()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_part_no text;
  v_part text;
  v_base numeric;
  v_qty numeric;
  v_before numeric;
  v_item record;
begin
  if tg_op = 'DELETE' then
    perform public.erp_upsert_source_movement(old.company_id, 'delivery', old.id::text, 'PART', null, null, null, 0, null, null, null);
    return old;
  end if;

  -- The line names the stock item it came from.
  if new.stock_item_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(new.company_id::text || ':' || coalesce(new.stock_item_kind, 'PART') || ':' || new.stock_item_id, 0));
    select * into v_item from public.erp_item_info(new.company_id, coalesce(new.stock_item_kind, 'PART'), new.stock_item_id);
    if not found then
      if tg_op = 'INSERT' then raise exception 'This finished goods item is no longer in the inventory' using errcode = '22023'; end if;
      return new;   -- the item was deleted later: the challan itself can still be edited
    end if;
    v_qty := case when coalesce(new.status, '') in ('Cancelled', 'Returned', 'Return') then 0
                  else coalesce(new.dispatch_qty, new.quantity, 0)::numeric end;
    if v_qty < 0 then raise exception 'Delivery quantity cannot be negative' using errcode = '22023'; end if;
    select coalesce(-sum(m.qty_change), 0) into v_before from public.cnc_stock_movements m
    where m.company_id = new.company_id and m.reference_type = 'delivery' and m.reference_id = new.id::text
      and m.item_kind = coalesce(new.stock_item_kind, 'PART') and m.item_id = new.stock_item_id;
    if v_qty > v_before and v_qty - v_before > v_item.stock then
      raise exception 'Only % in stock for %', v_item.stock + v_before, v_item.name using errcode = '23514';
    end if;
    perform public.erp_upsert_source_movement(new.company_id, 'delivery', new.id::text, coalesce(new.stock_item_kind, 'PART'), new.stock_item_id,
      'Delivery', 'OUT', -v_qty, new.delivery_no, coalesce(new.delivery_date::date, public.erp_today()),
      'Delivered to ' || coalesce(new.customer_name, 'customer'));
    return new;
  end if;

  -- Otherwise: part taken from the linked sales order (unchanged).
  select coalesce(nullif(so.part_no::text, ''), nullif(so.part_number::text, '')) into v_part_no
  from public.cnc_sales_orders so where so.id::text = new.sales_order_id::text and so.company_id = new.company_id;
  select p.id::text into v_part from public.cnc_parts p
  where p.company_id = new.company_id and p.part_no = v_part_no and coalesce(v_part_no, '') not in ('', 'N/A') limit 1;
  select qty into v_base from public.inventory_source_baselines
  where company_id = new.company_id and reference_type = 'delivery' and reference_id = new.id::text;
  v_qty := case when new.status = 'Cancelled' then 0 else coalesce(new.dispatch_qty, new.quantity, 0)::numeric end;
  perform public.erp_upsert_source_movement(new.company_id, 'delivery', new.id::text, 'PART', v_part,
    'Delivery', 'OUT', -(v_qty - coalesce(v_base, 0)), new.delivery_no, coalesce(new.delivery_date::date, public.erp_today()),
    'Delivered to ' || coalesce(new.customer_name, 'customer'));
  return new;
end;
$$;

create or replace function public.erp_validate_delivery_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_part_no text;
  v_stock numeric;
  v_requested numeric;
  v_old_qty numeric := 0;
begin
  if coalesce(new.status, '') = 'Cancelled' then
    return new;
  end if;

  -- A line that names its stock item is checked against that item in erp_stock_from_delivery.
  if new.stock_item_id is not null then return new; end if;

  select coalesce(nullif(so.part_no::text, ''), nullif(so.part_number::text, ''))
    into v_part_no
  from public.cnc_sales_orders so
  where so.id::text = new.sales_order_id::text
    and so.company_id = new.company_id;

  -- Older orders without a linked part master retain their existing workflow.
  if v_part_no is null then return new; end if;

  select coalesce(p.stock_qty, 0)::numeric into v_stock
  from public.cnc_parts p
  where p.company_id = new.company_id and p.part_no = v_part_no
  limit 1
  for update;

  -- If editing an existing delivery, its current ledger issue is available to replace.
  if tg_op = 'UPDATE' and coalesce(old.status, '') <> 'Cancelled' then
    v_old_qty := coalesce(old.dispatch_qty, old.quantity, 0)::numeric;
  end if;
  v_stock := coalesce(v_stock, 0) + v_old_qty;
  v_requested := coalesce(new.dispatch_qty, new.quantity, 0)::numeric;

  if v_requested < 0 then
    raise exception 'Delivery quantity cannot be negative' using errcode = '22023';
  end if;
  if v_requested > v_stock then
    raise exception 'Delivery quantity % exceeds available finished-goods stock % for part %',
      v_requested, v_stock, v_part_no using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.erp_validate_delivery_stock() from public, anon, authenticated;

commit;

notify pgrst, 'reload schema';
