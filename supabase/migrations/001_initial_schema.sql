-- ============================================================================
-- Egg Distribution & Sale Point Management System (Pakistan)
-- Supabase PostgreSQL Migration + Row Level Security (RLS)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Users & Role Profiles (linked to auth.users in Supabase)
CREATE TABLE IF NOT EXISTS public.users (
  id BIGSERIAL PRIMARY KEY,
  auth_uid UUID UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('admin', 'staff')),
  permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Business Settings (Singleton)
CREATE TABLE IF NOT EXISTS public.business_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  business_name TEXT NOT NULL DEFAULT 'Al-Rehman Egg Distributors',
  business_logo TEXT DEFAULT '',
  business_address TEXT NOT NULL DEFAULT 'Main Egg Market, Lahore, Pakistan',
  phone TEXT NOT NULL DEFAULT '0300-1234567',
  currency TEXT NOT NULL DEFAULT 'PKR',
  invoice_prefix TEXT NOT NULL DEFAULT 'INV',
  purchase_prefix TEXT NOT NULL DEFAULT 'PUR',
  next_invoice_number INTEGER NOT NULL DEFAULT 1001,
  next_purchase_number INTEGER NOT NULL DEFAULT 1001,
  next_payment_number INTEGER NOT NULL DEFAULT 1001,
  next_return_number INTEGER NOT NULL DEFAULT 1001,
  default_tray_eggs INTEGER NOT NULL DEFAULT 30,
  default_carton_trays INTEGER NOT NULL DEFAULT 12,
  low_stock_threshold_eggs INTEGER NOT NULL DEFAULT 360,
  allow_negative_stock_override BOOLEAN NOT NULL DEFAULT FALSE,
  payment_methods JSONB NOT NULL DEFAULT '["Cash","Bank Transfer","Easypaisa","JazzCash","Other"]'::jsonb,
  expense_categories JSONB NOT NULL DEFAULT '["Transportation","Loading / Unloading","Labour","Rent","Electricity","Fuel","Packaging","Other"]'::jsonb,
  date_format TEXT NOT NULL DEFAULT 'DD-MM-YYYY',
  timezone TEXT NOT NULL DEFAULT 'Asia/Karachi',
  language TEXT NOT NULL DEFAULT 'en',
  receipt_footer TEXT NOT NULL DEFAULT 'Thank you for your business!',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Egg Categories (Stock internally stored in individual eggs)
CREATE TABLE IF NOT EXISTS public.egg_categories (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  urdu_name TEXT DEFAULT '',
  description TEXT DEFAULT '',
  tray_eggs INTEGER NOT NULL DEFAULT 30,
  carton_trays INTEGER NOT NULL DEFAULT 12,
  default_purchase_rate_tray NUMERIC(14,2) NOT NULL DEFAULT 0,
  default_selling_rate_tray NUMERIC(14,2) NOT NULL DEFAULT 0,
  low_stock_threshold_eggs INTEGER NOT NULL DEFAULT 360,
  current_stock_eggs INTEGER NOT NULL DEFAULT 0,
  avg_cost_per_egg NUMERIC(14,4) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Products (Category x Unit catalog)
CREATE TABLE IF NOT EXISTS public.products (
  id BIGSERIAL PRIMARY KEY,
  category_id BIGINT NOT NULL REFERENCES public.egg_categories(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  unit_type TEXT NOT NULL CHECK (unit_type IN ('carton', 'tray', 'dozen', 'piece')),
  eggs_per_unit INTEGER NOT NULL,
  purchase_rate NUMERIC(14,2) NOT NULL DEFAULT 0,
  selling_rate NUMERIC(14,2) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(category_id, unit_type)
);

-- 5. Suppliers
CREATE TABLE IF NOT EXISTS public.suppliers (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  business_name TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  address TEXT DEFAULT '',
  city TEXT DEFAULT '',
  opening_balance NUMERIC(14,2) NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Customers / Retail Shops
CREATE TABLE IF NOT EXISTS public.customers (
  id BIGSERIAL PRIMARY KEY,
  shop_name TEXT NOT NULL,
  owner_name TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  address TEXT DEFAULT '',
  area TEXT DEFAULT '',
  city TEXT DEFAULT '',
  opening_balance NUMERIC(14,2) NOT NULL DEFAULT 0,
  credit_limit NUMERIC(14,2) NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Purchases & Purchase Items
CREATE TABLE IF NOT EXISTS public.purchases (
  id BIGSERIAL PRIMARY KEY,
  invoice_number TEXT NOT NULL UNIQUE,
  purchase_date DATE NOT NULL,
  supplier_id BIGINT NOT NULL REFERENCES public.suppliers(id),
  total_eggs INTEGER NOT NULL DEFAULT 0,
  subtotal NUMERIC(14,2) NOT NULL DEFAULT 0,
  discount NUMERIC(14,2) NOT NULL DEFAULT 0,
  additional_expenses NUMERIC(14,2) NOT NULL DEFAULT 0,
  final_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  amount_paid NUMERIC(14,2) NOT NULL DEFAULT 0,
  remaining_balance NUMERIC(14,2) NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'Cash',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  notes TEXT DEFAULT '',
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_by BIGINT REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.purchase_items (
  id BIGSERIAL PRIMARY KEY,
  purchase_id BIGINT NOT NULL REFERENCES public.purchases(id) ON DELETE CASCADE,
  category_id BIGINT NOT NULL REFERENCES public.egg_categories(id),
  cartons INTEGER NOT NULL DEFAULT 0,
  trays INTEGER NOT NULL DEFAULT 0,
  dozens INTEGER NOT NULL DEFAULT 0,
  pieces INTEGER NOT NULL DEFAULT 0,
  total_eggs INTEGER NOT NULL,
  rate_unit TEXT NOT NULL CHECK (rate_unit IN ('carton', 'tray', 'dozen', 'piece')),
  purchase_rate NUMERIC(14,2) NOT NULL,
  line_total NUMERIC(14,2) NOT NULL,
  cost_per_egg NUMERIC(14,4) NOT NULL
);

-- 8. Sales & Sale Items
CREATE TABLE IF NOT EXISTS public.sales (
  id BIGSERIAL PRIMARY KEY,
  invoice_number TEXT NOT NULL UNIQUE,
  sale_date DATE NOT NULL,
  sale_time TIME NOT NULL,
  customer_id BIGINT NOT NULL REFERENCES public.customers(id),
  total_eggs INTEGER NOT NULL DEFAULT 0,
  subtotal NUMERIC(14,2) NOT NULL DEFAULT 0,
  discount NUMERIC(14,2) NOT NULL DEFAULT 0,
  grand_total NUMERIC(14,2) NOT NULL DEFAULT 0,
  previous_balance NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_payable NUMERIC(14,2) NOT NULL DEFAULT 0,
  amount_received NUMERIC(14,2) NOT NULL DEFAULT 0,
  remaining_balance NUMERIC(14,2) NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'Cash',
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('paid', 'partial', 'unpaid')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  notes TEXT DEFAULT '',
  override_stock BOOLEAN NOT NULL DEFAULT FALSE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_by BIGINT REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.sale_items (
  id BIGSERIAL PRIMARY KEY,
  sale_id BIGINT NOT NULL REFERENCES public.sales(id) ON DELETE CASCADE,
  category_id BIGINT NOT NULL REFERENCES public.egg_categories(id),
  quantity NUMERIC(12,2) NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('carton', 'tray', 'dozen', 'piece')),
  eggs_per_unit INTEGER NOT NULL,
  total_eggs INTEGER NOT NULL,
  rate_per_unit NUMERIC(14,2) NOT NULL,
  line_total NUMERIC(14,2) NOT NULL,
  unit_cost_per_egg NUMERIC(14,4) NOT NULL DEFAULT 0
);

-- 9. Payments
CREATE TABLE IF NOT EXISTS public.payments (
  id BIGSERIAL PRIMARY KEY,
  receipt_number TEXT NOT NULL UNIQUE,
  party_type TEXT NOT NULL CHECK (party_type IN ('customer', 'supplier')),
  customer_id BIGINT REFERENCES public.customers(id),
  supplier_id BIGINT REFERENCES public.suppliers(id),
  sale_id BIGINT REFERENCES public.sales(id),
  purchase_id BIGINT REFERENCES public.purchases(id),
  payment_date DATE NOT NULL,
  amount NUMERIC(14,2) NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'Cash',
  reference_number TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_by BIGINT REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Customer & Supplier Ledgers
CREATE TABLE IF NOT EXISTS public.customer_ledger (
  id BIGSERIAL PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES public.customers(id),
  entry_date DATE NOT NULL,
  transaction_type TEXT NOT NULL,
  reference_id BIGINT,
  reference_number TEXT DEFAULT '',
  description TEXT NOT NULL,
  debit NUMERIC(14,2) NOT NULL DEFAULT 0,
  credit NUMERIC(14,2) NOT NULL DEFAULT 0,
  running_balance NUMERIC(14,2) NOT NULL DEFAULT 0,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_by BIGINT REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.supplier_ledger (
  id BIGSERIAL PRIMARY KEY,
  supplier_id BIGINT NOT NULL REFERENCES public.suppliers(id),
  entry_date DATE NOT NULL,
  transaction_type TEXT NOT NULL,
  reference_id BIGINT,
  reference_number TEXT DEFAULT '',
  description TEXT NOT NULL,
  debit NUMERIC(14,2) NOT NULL DEFAULT 0,
  credit NUMERIC(14,2) NOT NULL DEFAULT 0,
  running_balance NUMERIC(14,2) NOT NULL DEFAULT 0,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_by BIGINT REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Stock Movements & Adjustments
CREATE TABLE IF NOT EXISTS public.stock_movements (
  id BIGSERIAL PRIMARY KEY,
  category_id BIGINT NOT NULL REFERENCES public.egg_categories(id),
  movement_date DATE NOT NULL,
  movement_type TEXT NOT NULL,
  quantity_eggs INTEGER NOT NULL,
  balance_after_eggs INTEGER NOT NULL,
  unit_cost_per_egg NUMERIC(14,4) NOT NULL DEFAULT 0,
  reference_type TEXT DEFAULT '',
  reference_id BIGINT,
  reference_number TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_by BIGINT REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.stock_adjustments (
  id BIGSERIAL PRIMARY KEY,
  category_id BIGINT NOT NULL REFERENCES public.egg_categories(id),
  adjustment_date DATE NOT NULL,
  adjustment_type TEXT NOT NULL CHECK (adjustment_type IN ('opening', 'add', 'subtract', 'damage')),
  cartons INTEGER NOT NULL DEFAULT 0,
  trays INTEGER NOT NULL DEFAULT 0,
  dozens INTEGER NOT NULL DEFAULT 0,
  pieces INTEGER NOT NULL DEFAULT 0,
  quantity_eggs INTEGER NOT NULL,
  unit_cost_per_egg NUMERIC(14,4) NOT NULL DEFAULT 0,
  total_cost NUMERIC(14,2) NOT NULL DEFAULT 0,
  reason TEXT NOT NULL,
  notes TEXT DEFAULT '',
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_by BIGINT REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. Returns & Damaged Eggs
CREATE TABLE IF NOT EXISTS public.returns (
  id BIGSERIAL PRIMARY KEY,
  return_number TEXT NOT NULL UNIQUE,
  return_type TEXT NOT NULL CHECK (return_type IN ('customer_return', 'supplier_return', 'damaged', 'expired')),
  return_date DATE NOT NULL,
  customer_id BIGINT REFERENCES public.customers(id),
  supplier_id BIGINT REFERENCES public.suppliers(id),
  original_sale_id BIGINT REFERENCES public.sales(id),
  original_purchase_id BIGINT REFERENCES public.purchases(id),
  category_id BIGINT NOT NULL REFERENCES public.egg_categories(id),
  quantity NUMERIC(12,2) NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('carton', 'tray', 'dozen', 'piece')),
  total_eggs INTEGER NOT NULL,
  is_saleable BOOLEAN NOT NULL DEFAULT FALSE,
  refund_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  unit_cost_per_egg NUMERIC(14,4) NOT NULL DEFAULT 0,
  total_cost NUMERIC(14,2) NOT NULL DEFAULT 0,
  reason TEXT NOT NULL,
  notes TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_by BIGINT REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. Expenses & Audit Logs
CREATE TABLE IF NOT EXISTS public.expenses (
  id BIGSERIAL PRIMARY KEY,
  expense_date DATE NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  amount NUMERIC(14,2) NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'Cash',
  notes TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_by BIGINT REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES public.users(id),
  username TEXT NOT NULL DEFAULT 'system',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id BIGINT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- Row Level Security (RLS) Policies for Supabase Deployment
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN LANGUAGE SQL SECURITY DEFINER AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE auth_uid = auth.uid() AND role = 'admin' AND is_active = TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_staff()
RETURNS BOOLEAN LANGUAGE SQL SECURITY DEFINER AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE auth_uid = auth.uid() AND is_active = TRUE
  );
$$;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'users','business_settings','egg_categories','products','suppliers','customers',
    'purchases','purchase_items','sales','sale_items','payments','customer_ledger',
    'supplier_ledger','stock_movements','stock_adjustments','returns','expenses','audit_logs'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('CREATE POLICY "active_staff_read_%I" ON public.%I FOR SELECT USING (public.is_active_staff());', tbl, tbl);
  END LOOP;
END $$;

-- Admin-only mutations on sensitive configuration & user tables
CREATE POLICY "admin_manage_users" ON public.users FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY "admin_manage_settings" ON public.business_settings FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY "staff_write_sales" ON public.sales FOR INSERT WITH CHECK (public.is_active_staff());
CREATE POLICY "staff_write_sale_items" ON public.sale_items FOR INSERT WITH CHECK (public.is_active_staff());
CREATE POLICY "staff_write_payments" ON public.payments FOR INSERT WITH CHECK (public.is_active_staff());
CREATE POLICY "staff_write_expenses" ON public.expenses FOR INSERT WITH CHECK (public.is_active_staff());
CREATE POLICY "staff_write_returns" ON public.returns FOR INSERT WITH CHECK (public.is_active_staff());
CREATE POLICY "admin_write_purchases" ON public.purchases FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY "admin_write_ledgers_cust" ON public.customer_ledger FOR ALL USING (public.is_active_staff()) WITH CHECK (public.is_active_staff());
CREATE POLICY "admin_write_ledgers_sup" ON public.supplier_ledger FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY "staff_write_stock_movements" ON public.stock_movements FOR ALL USING (public.is_active_staff()) WITH CHECK (public.is_active_staff());
CREATE POLICY "staff_write_audit" ON public.audit_logs FOR INSERT WITH CHECK (public.is_active_staff());
