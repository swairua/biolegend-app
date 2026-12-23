-- Expenses module: accounting periods, categories, and expenses
-- Attached to accounting periods for financial statements (P&L / expense summaries)

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- -----------------------------------------------------------------------------
-- Accounting periods
-- -----------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE accounting_period_status AS ENUM ('open', 'closed', 'locked');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS accounting_periods (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status accounting_period_status NOT NULL DEFAULT 'open',
  notes TEXT,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT accounting_periods_date_range CHECK (end_date >= start_date),
  CONSTRAINT accounting_periods_company_name_unique UNIQUE (company_id, name)
);

CREATE INDEX IF NOT EXISTS idx_accounting_periods_company_id ON accounting_periods(company_id);
CREATE INDEX IF NOT EXISTS idx_accounting_periods_status ON accounting_periods(status);
CREATE INDEX IF NOT EXISTS idx_accounting_periods_dates ON accounting_periods(company_id, start_date, end_date);

-- Prevent overlapping periods per company
CREATE OR REPLACE FUNCTION check_accounting_period_overlap()
RETURNS TRIGGER AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM accounting_periods ap
    WHERE ap.company_id = NEW.company_id
      AND ap.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
      AND daterange(ap.start_date, ap.end_date, '[]') && daterange(NEW.start_date, NEW.end_date, '[]')
  ) THEN
    RAISE EXCEPTION 'Accounting period overlaps an existing period for this company';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_accounting_periods_no_overlap ON accounting_periods;
CREATE TRIGGER trg_accounting_periods_no_overlap
BEFORE INSERT OR UPDATE ON accounting_periods
FOR EACH ROW EXECUTE FUNCTION check_accounting_period_overlap();

-- -----------------------------------------------------------------------------
-- Expense categories
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS expense_categories (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  code VARCHAR(50),
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT expense_categories_company_name_unique UNIQUE (company_id, name)
);

CREATE INDEX IF NOT EXISTS idx_expense_categories_company_id ON expense_categories(company_id);
CREATE INDEX IF NOT EXISTS idx_expense_categories_active ON expense_categories(company_id, is_active);

-- -----------------------------------------------------------------------------
-- Expenses
-- -----------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE expense_status AS ENUM ('draft', 'posted', 'void');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS expenses (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES expense_categories(id),
  period_id UUID NOT NULL REFERENCES accounting_periods(id),
  expense_number VARCHAR(100) NOT NULL,
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  payee VARCHAR(255),
  description TEXT,
  amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  tax_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  total_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  currency_code VARCHAR(3) DEFAULT 'KES',
  exchange_rate DECIMAL(15,6) DEFAULT 1,
  base_amount DECIMAL(15,2),
  payment_method VARCHAR(50),
  payment_reference VARCHAR(150),
  source_type VARCHAR(50),
  source_id UUID,
  status expense_status NOT NULL DEFAULT 'posted',
  notes TEXT,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT expenses_company_number_unique UNIQUE (company_id, expense_number),
  CONSTRAINT expenses_amounts_non_negative CHECK (amount >= 0 AND tax_amount >= 0 AND total_amount >= 0)
);

CREATE INDEX IF NOT EXISTS idx_expenses_company_id ON expenses(company_id);
CREATE INDEX IF NOT EXISTS idx_expenses_period_id ON expenses(period_id);
CREATE INDEX IF NOT EXISTS idx_expenses_category_id ON expenses(category_id);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
CREATE INDEX IF NOT EXISTS idx_expenses_status ON expenses(status);
CREATE INDEX IF NOT EXISTS idx_expenses_source ON expenses(source_type, source_id);

-- -----------------------------------------------------------------------------
-- Expense number generation
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION generate_expense_number(company_uuid UUID)
RETURNS TEXT AS $$
DECLARE
  next_num INTEGER;
  year_part TEXT;
BEGIN
  year_part := TO_CHAR(CURRENT_DATE, 'YYYY');
  SELECT COALESCE(MAX(
    CASE WHEN expense_number ~ ('^EXP-' || year_part || '-[0-9]+$')
      THEN NULLIF(regexp_replace(expense_number, '^.*-([0-9]+)$', '\1'), '')::INTEGER
      ELSE NULL END
  ), 0) + 1
  INTO next_num
  FROM expenses
  WHERE company_id = company_uuid;

  RETURN 'EXP-' || year_part || '-' || LPAD(next_num::TEXT, 4, '0');
END;
$$ LANGUAGE plpgsql;

-- -----------------------------------------------------------------------------
-- Enforce period/date/status rules
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION validate_expense_period()
RETURNS TRIGGER AS $$
DECLARE
  p accounting_periods%ROWTYPE;
BEGIN
  SELECT * INTO p FROM accounting_periods WHERE id = NEW.period_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Accounting period not found';
  END IF;

  IF p.company_id <> NEW.company_id THEN
    RAISE EXCEPTION 'Expense period must belong to the same company';
  END IF;

  IF NEW.expense_date < p.start_date OR NEW.expense_date > p.end_date THEN
    RAISE EXCEPTION 'Expense date (%) must fall within accounting period "%" (% to %)', NEW.expense_date, p.name, p.start_date, p.end_date;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF p.status <> 'open' AND NEW.status = 'posted' THEN
      RAISE EXCEPTION 'Cannot post an expense to a % accounting period', p.status;
    END IF;
  ELSE
    -- On update, block posting changes inside a non-open period (except voiding already-posted in open periods only)
    IF p.status <> 'open' AND (NEW.status = 'posted' OR OLD.status = 'posted') THEN
      RAISE EXCEPTION 'Cannot modify a posted expense in a % accounting period', p.status;
    END IF;
  END IF;

  -- Keep base_amount consistent
  IF NEW.base_amount IS NULL THEN
    NEW.base_amount := ROUND(COALESCE(NEW.total_amount, 0) * COALESCE(NEW.exchange_rate, 1), 2);
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_validate_expense_period ON expenses;
CREATE TRIGGER trg_validate_expense_period
BEFORE INSERT OR UPDATE ON expenses
FOR EACH ROW EXECUTE FUNCTION validate_expense_period();

-- -----------------------------------------------------------------------------
-- Default categories per company (idempotent)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION seed_default_expense_categories(company_uuid UUID)
RETURNS VOID AS $$
DECLARE
  cat TEXT;
  cats TEXT[] := ARRAY[
    'Rent',
    'Water',
    'Electricity',
    'Internet & Airtime',
    'Salaries & Wages',
    'Delivery & Transport',
    'Fuel',
    'Office Supplies',
    'Repairs & Maintenance',
    'Marketing & Advertising',
    'Bank Charges',
    'Taxes & Licenses',
    'Professional Fees',
    'Insurance',
    'Miscellaneous'
  ];
BEGIN
  FOREACH cat IN ARRAY cats LOOP
    INSERT INTO expense_categories (company_id, name, is_system)
    VALUES (company_uuid, cat, TRUE)
    ON CONFLICT (company_id, name) DO NOTHING;
  END LOOP;
END;
$$ LANGUAGE plpgsql;

-- Seed for existing companies
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT id FROM companies LOOP
    PERFORM seed_default_expense_categories(r.id);
  END LOOP;
END $$;

-- Auto-seed for new companies
CREATE OR REPLACE FUNCTION trg_seed_expense_categories_for_company()
RETURNS TRIGGER AS $$
BEGIN
  PERFORM seed_default_expense_categories(NEW.id);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_company_seed_expense_categories ON companies;
CREATE TRIGGER trg_company_seed_expense_categories
AFTER INSERT ON companies
FOR EACH ROW EXECUTE FUNCTION trg_seed_expense_categories_for_company();

-- -----------------------------------------------------------------------------
-- Updated-at triggers (uses existing helper if present)
-- -----------------------------------------------------------------------------
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'update_updated_at_column') THEN
    DROP TRIGGER IF EXISTS update_accounting_periods_updated_at ON accounting_periods;
    CREATE TRIGGER update_accounting_periods_updated_at BEFORE UPDATE ON accounting_periods
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

    DROP TRIGGER IF EXISTS update_expense_categories_updated_at ON expense_categories;
    CREATE TRIGGER update_expense_categories_updated_at BEFORE UPDATE ON expense_categories
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

    DROP TRIGGER IF EXISTS update_expenses_updated_at ON expenses;
    CREATE TRIGGER update_expenses_updated_at BEFORE UPDATE ON expenses
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- RLS (company-scoped, aligned with common app pattern)
-- -----------------------------------------------------------------------------
ALTER TABLE accounting_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE expense_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;

-- Policies: allow authenticated users to access rows for companies they belong to.
-- This matches typical Supabase company-member patterns; adjust if your project uses a different membership table.
DO $$ BEGIN
  -- accounting_periods
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'accounting_periods' AND policyname = 'accounting_periods_company_access') THEN
    CREATE POLICY accounting_periods_company_access ON accounting_periods
      FOR ALL TO authenticated
      USING (company_id IN (SELECT company_id FROM profiles WHERE id = auth.uid()))
      WITH CHECK (company_id IN (SELECT company_id FROM profiles WHERE id = auth.uid()));
  END IF;

  -- expense_categories
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'expense_categories' AND policyname = 'expense_categories_company_access') THEN
    CREATE POLICY expense_categories_company_access ON expense_categories
      FOR ALL TO authenticated
      USING (company_id IN (SELECT company_id FROM profiles WHERE id = auth.uid()))
      WITH CHECK (company_id IN (SELECT company_id FROM profiles WHERE id = auth.uid()));
  END IF;

  -- expenses
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'expenses' AND policyname = 'expenses_company_access') THEN
    CREATE POLICY expenses_company_access ON expenses
      FOR ALL TO authenticated
      USING (company_id IN (SELECT company_id FROM profiles WHERE id = auth.uid()))
      WITH CHECK (company_id IN (SELECT company_id FROM profiles WHERE id = auth.uid()));
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- Convenience view for financial statements (P&L expense side)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW expense_report_view AS
SELECT
  e.id,
  e.company_id,
  e.period_id,
  ap.name AS period_name,
  ap.start_date AS period_start_date,
  ap.end_date AS period_end_date,
  e.category_id,
  ec.name AS category_name,
  e.expense_number,
  e.expense_date,
  e.payee,
  e.description,
  e.amount,
  e.tax_amount,
  e.total_amount,
  e.base_amount,
  e.currency_code,
  e.payment_method,
  e.payment_reference,
  e.status,
  e.source_type,
  e.source_id,
  e.created_at
FROM expenses e
JOIN accounting_periods ap ON ap.id = e.period_id
JOIN expense_categories ec ON ec.id = e.category_id;
