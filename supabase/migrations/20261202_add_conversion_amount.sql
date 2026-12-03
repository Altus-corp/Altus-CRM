-- The "Converted" activity resolution needs an amount entered alongside it (same idea as "Verbal
-- Yes"/"Follow up" requiring a follow-up date + note) — stored here so dashboards (e.g. Ambassador
-- Overview's "Conversion Amt" tile) can sum it per ambassador/product.
alter table lead_product_assignments add column if not exists conversion_amount numeric;
