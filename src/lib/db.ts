import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { Pool, types, type PoolClient } from "pg";
import { timestampPKT } from "./pkt";

// Ensure PostgreSQL BIGINT (20) and NUMERIC (1700) parse as JS numbers instead of strings
types.setTypeParser(20, (val: string) => parseInt(val, 10));
types.setTypeParser(1700, (val: string) => parseFloat(val));

export type SqlParam = string | number | boolean | null | undefined;

export interface DbClient {
  readonly dialect: "postgres" | "sqlite";
  query<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | undefined>;
  run(sql: string, params?: SqlParam[]): Promise<{ changes: number }>;
  insert(sql: string, params?: SqlParam[]): Promise<number>;
  exec(sql: string): Promise<void>;
}

interface TxStore {
  client: DbClient;
  depth: number;
}

const txStorage = new AsyncLocalStorage<TxStore>();

declare global {
  // eslint-disable-next-line no-var
  var __eggPgPool: Pool | undefined;
  // eslint-disable-next-line no-var
  var __eggPgUrl: string | undefined;
  // eslint-disable-next-line no-var
  var __eggSqliteDb: import("node:sqlite").DatabaseSync | undefined;
  // eslint-disable-next-line no-var
  var __eggSqlitePath: string | undefined;
  // eslint-disable-next-line no-var
  var __eggDbInitPromise: Promise<void> | undefined;
  // eslint-disable-next-line no-var
  var __eggDbInitKey: string | undefined;
}

export function hashPasswordSync(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPasswordSync(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, "hex");
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

let cachedDotEnv: Record<string, string> | null = null;

export function readDotEnvVar(key: string): string {
  const fromProc = process.env[key]?.trim();
  if (fromProc) return fromProc;

  if (cachedDotEnv === null) {
    cachedDotEnv = {};
    try {
      const envPath = path.join(process.cwd(), ".env");
      if (fs.existsSync(envPath)) {
        const raw = fs.readFileSync(envPath, "utf8");
        for (const line of raw.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith("#")) continue;
          const eqIdx = trimmed.indexOf("=");
          if (eqIdx <= 0) continue;
          const k = trimmed.slice(0, eqIdx).trim();
          let v = trimmed.slice(eqIdx + 1).trim();
          if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
            v = v.slice(1, -1);
          }
          cachedDotEnv[k] = v.trim();
        }
      }
    } catch {
      // ignore if .env not readable
    }
  }
  return cachedDotEnv[key] || "";
}

export function getPostgresUrl(): string | null {
  if (process.env.FORCE_LOCAL_SQLITE === "1") return null;
  const url =
    readDotEnvVar("DATABASE_URL") ||
    readDotEnvVar("POSTGRES_URL") ||
    readDotEnvVar("POSTGRES_PRISMA_URL") ||
    readDotEnvVar("SUPABASE_DB_URL") ||
    "";
  const trimmed = url.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function getDbPath(): string {
  if (process.env.EGG_DB_PATH) {
    return path.resolve(process.env.EGG_DB_PATH);
  }
  if (process.env.VERCEL === "1" || process.env.VERCEL === "true") {
    return path.join(os.tmpdir(), "egg-sales.db");
  }
  return path.join(process.cwd(), "data", "egg-sales.db");
}

/** Converts SQLite-style `?` placeholders into PostgreSQL `$1, $2, ...` safely */
function toPgSql(sql: string): string {
  let idx = 0;
  let inSingleQuote = false;
  let out = "";
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
    } else if (ch === "?" && !inSingleQuote) {
      idx++;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function normalizeParams(params: SqlParam[] = []): Array<string | number | null> {
  return params.map((p) => {
    if (p === undefined || p === null) return null;
    if (typeof p === "boolean") return p ? 1 : 0;
    return p;
  });
}

function createPgWrapper(runner: Pool | PoolClient): DbClient {
  return {
    dialect: "postgres",
    async query<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
      const res = await runner.query(toPgSql(sql), normalizeParams(params));
      return res.rows as T[];
    },
    async get<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T | undefined> {
      const res = await runner.query(toPgSql(sql), normalizeParams(params));
      return (res.rows[0] as T) ?? undefined;
    },
    async run(sql: string, params: SqlParam[] = []): Promise<{ changes: number }> {
      const res = await runner.query(toPgSql(sql), normalizeParams(params));
      return { changes: res.rowCount ?? 0 };
    },
    async insert(sql: string, params: SqlParam[] = []): Promise<number> {
      const hasReturning = /\breturning\b/i.test(sql);
      const finalSql = hasReturning ? sql : `${sql.trim().replace(/;$/, "")} RETURNING id`;
      const res = await runner.query(toPgSql(finalSql), normalizeParams(params));
      return Number(res.rows[0]?.id ?? 0);
    },
    async exec(sql: string): Promise<void> {
      await runner.query(sql);
    },
  };
}

function createSqliteWrapper(db: import("node:sqlite").DatabaseSync): DbClient {
  return {
    dialect: "sqlite",
    async query<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
      return db.prepare(sql).all(...normalizeParams(params)) as T[];
    },
    async get<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T | undefined> {
      return db.prepare(sql).get(...normalizeParams(params)) as T | undefined;
    },
    async run(sql: string, params: SqlParam[] = []): Promise<{ changes: number }> {
      const res = db.prepare(sql).run(...normalizeParams(params));
      return { changes: Number(res.changes ?? 0) };
    },
    async insert(sql: string, params: SqlParam[] = []): Promise<number> {
      const res = db.prepare(sql).run(...normalizeParams(params));
      return Number(res.lastInsertRowid ?? 0);
    },
    async exec(sql: string): Promise<void> {
      db.exec(sql);
    },
  };
}

function buildSchemaSql(dialect: "postgres" | "sqlite"): string {
  const pk = dialect === "postgres" ? "SERIAL PRIMARY KEY" : "INTEGER PRIMARY KEY AUTOINCREMENT";
  const num = dialect === "postgres" ? "DOUBLE PRECISION" : "REAL";
  const pragma =
    dialect === "sqlite"
      ? `PRAGMA foreign_keys = ON;\nPRAGMA journal_mode = DELETE;\nPRAGMA busy_timeout = 5000;\n`
      : "";

  return `
    ${pragma}

    CREATE TABLE IF NOT EXISTS users (
      id ${pk},
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('admin', 'staff')),
      permissions TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS business_settings (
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
      allow_negative_stock_override INTEGER NOT NULL DEFAULT 0,
      payment_methods TEXT NOT NULL DEFAULT '["Cash","Bank Transfer","Easypaisa","JazzCash","Other"]',
      expense_categories TEXT NOT NULL DEFAULT '["Transportation","Loading / Unloading","Labour","Rent","Electricity","Fuel","Packaging","Other"]',
      date_format TEXT NOT NULL DEFAULT 'DD-MM-YYYY',
      timezone TEXT NOT NULL DEFAULT 'Asia/Karachi',
      language TEXT NOT NULL DEFAULT 'en',
      receipt_footer TEXT NOT NULL DEFAULT 'Thank you for your business!',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS egg_categories (
      id ${pk},
      name TEXT NOT NULL UNIQUE,
      urdu_name TEXT DEFAULT '',
      description TEXT DEFAULT '',
      tray_eggs INTEGER NOT NULL DEFAULT 30,
      carton_trays INTEGER NOT NULL DEFAULT 12,
      default_purchase_rate_tray ${num} NOT NULL DEFAULT 0,
      default_selling_rate_tray ${num} NOT NULL DEFAULT 0,
      low_stock_threshold_eggs INTEGER NOT NULL DEFAULT 360,
      current_stock_eggs INTEGER NOT NULL DEFAULT 0,
      avg_cost_per_egg ${num} NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id ${pk},
      category_id INTEGER NOT NULL REFERENCES egg_categories(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      unit_type TEXT NOT NULL CHECK (unit_type IN ('carton', 'tray', 'dozen', 'piece')),
      eggs_per_unit INTEGER NOT NULL,
      purchase_rate ${num} NOT NULL DEFAULT 0,
      selling_rate ${num} NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(category_id, unit_type)
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id ${pk},
      name TEXT NOT NULL,
      business_name TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      address TEXT DEFAULT '',
      city TEXT DEFAULT '',
      opening_balance ${num} NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customers (
      id ${pk},
      shop_name TEXT NOT NULL,
      owner_name TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      address TEXT DEFAULT '',
      area TEXT DEFAULT '',
      city TEXT DEFAULT '',
      opening_balance ${num} NOT NULL DEFAULT 0,
      credit_limit ${num} NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchases (
      id ${pk},
      invoice_number TEXT NOT NULL UNIQUE,
      purchase_date TEXT NOT NULL,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
      total_eggs INTEGER NOT NULL DEFAULT 0,
      subtotal ${num} NOT NULL DEFAULT 0,
      discount ${num} NOT NULL DEFAULT 0,
      additional_expenses ${num} NOT NULL DEFAULT 0,
      final_amount ${num} NOT NULL DEFAULT 0,
      amount_paid ${num} NOT NULL DEFAULT 0,
      remaining_balance ${num} NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
      notes TEXT DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_items (
      id ${pk},
      purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
      category_id INTEGER NOT NULL REFERENCES egg_categories(id),
      cartons INTEGER NOT NULL DEFAULT 0,
      trays INTEGER NOT NULL DEFAULT 0,
      dozens INTEGER NOT NULL DEFAULT 0,
      pieces INTEGER NOT NULL DEFAULT 0,
      total_eggs INTEGER NOT NULL,
      rate_unit TEXT NOT NULL CHECK (rate_unit IN ('carton', 'tray', 'dozen', 'piece')),
      purchase_rate ${num} NOT NULL,
      line_total ${num} NOT NULL,
      cost_per_egg ${num} NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sales (
      id ${pk},
      invoice_number TEXT NOT NULL UNIQUE,
      sale_date TEXT NOT NULL,
      sale_time TEXT NOT NULL,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      total_eggs INTEGER NOT NULL DEFAULT 0,
      subtotal ${num} NOT NULL DEFAULT 0,
      discount ${num} NOT NULL DEFAULT 0,
      grand_total ${num} NOT NULL DEFAULT 0,
      previous_balance ${num} NOT NULL DEFAULT 0,
      total_payable ${num} NOT NULL DEFAULT 0,
      amount_received ${num} NOT NULL DEFAULT 0,
      remaining_balance ${num} NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('paid', 'partial', 'unpaid')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
      notes TEXT DEFAULT '',
      override_stock INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sale_items (
      id ${pk},
      sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      category_id INTEGER NOT NULL REFERENCES egg_categories(id),
      quantity ${num} NOT NULL,
      unit TEXT NOT NULL CHECK (unit IN ('carton', 'tray', 'dozen', 'piece')),
      eggs_per_unit INTEGER NOT NULL,
      total_eggs INTEGER NOT NULL,
      rate_per_unit ${num} NOT NULL,
      line_total ${num} NOT NULL,
      unit_cost_per_egg ${num} NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS payments (
      id ${pk},
      receipt_number TEXT NOT NULL UNIQUE,
      party_type TEXT NOT NULL CHECK (party_type IN ('customer', 'supplier')),
      customer_id INTEGER REFERENCES customers(id),
      supplier_id INTEGER REFERENCES suppliers(id),
      sale_id INTEGER REFERENCES sales(id),
      purchase_id INTEGER REFERENCES purchases(id),
      payment_date TEXT NOT NULL,
      amount ${num} NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      reference_number TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customer_ledger (
      id ${pk},
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      entry_date TEXT NOT NULL,
      transaction_type TEXT NOT NULL,
      reference_id INTEGER,
      reference_number TEXT DEFAULT '',
      description TEXT NOT NULL,
      debit ${num} NOT NULL DEFAULT 0,
      credit ${num} NOT NULL DEFAULT 0,
      running_balance ${num} NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS supplier_ledger (
      id ${pk},
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
      entry_date TEXT NOT NULL,
      transaction_type TEXT NOT NULL,
      reference_id INTEGER,
      reference_number TEXT DEFAULT '',
      description TEXT NOT NULL,
      debit ${num} NOT NULL DEFAULT 0,
      credit ${num} NOT NULL DEFAULT 0,
      running_balance ${num} NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id ${pk},
      category_id INTEGER NOT NULL REFERENCES egg_categories(id),
      movement_date TEXT NOT NULL,
      movement_type TEXT NOT NULL,
      quantity_eggs INTEGER NOT NULL,
      balance_after_eggs INTEGER NOT NULL,
      unit_cost_per_egg ${num} NOT NULL DEFAULT 0,
      reference_type TEXT DEFAULT '',
      reference_id INTEGER,
      reference_number TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stock_adjustments (
      id ${pk},
      category_id INTEGER NOT NULL REFERENCES egg_categories(id),
      adjustment_date TEXT NOT NULL,
      adjustment_type TEXT NOT NULL CHECK (adjustment_type IN ('opening', 'add', 'subtract', 'damage')),
      cartons INTEGER NOT NULL DEFAULT 0,
      trays INTEGER NOT NULL DEFAULT 0,
      dozens INTEGER NOT NULL DEFAULT 0,
      pieces INTEGER NOT NULL DEFAULT 0,
      quantity_eggs INTEGER NOT NULL,
      unit_cost_per_egg ${num} NOT NULL DEFAULT 0,
      total_cost ${num} NOT NULL DEFAULT 0,
      reason TEXT NOT NULL,
      notes TEXT DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS returns (
      id ${pk},
      return_number TEXT NOT NULL UNIQUE,
      return_type TEXT NOT NULL CHECK (return_type IN ('customer_return', 'supplier_return', 'damaged', 'expired')),
      return_date TEXT NOT NULL,
      customer_id INTEGER REFERENCES customers(id),
      supplier_id INTEGER REFERENCES suppliers(id),
      original_sale_id INTEGER REFERENCES sales(id),
      original_purchase_id INTEGER REFERENCES purchases(id),
      category_id INTEGER NOT NULL REFERENCES egg_categories(id),
      quantity ${num} NOT NULL,
      unit TEXT NOT NULL CHECK (unit IN ('carton', 'tray', 'dozen', 'piece')),
      total_eggs INTEGER NOT NULL,
      is_saleable INTEGER NOT NULL DEFAULT 0,
      refund_amount ${num} NOT NULL DEFAULT 0,
      unit_cost_per_egg ${num} NOT NULL DEFAULT 0,
      total_cost ${num} NOT NULL DEFAULT 0,
      reason TEXT NOT NULL,
      notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id ${pk},
      expense_date TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      amount ${num} NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id ${pk},
      user_id INTEGER REFERENCES users(id),
      username TEXT NOT NULL DEFAULT 'system',
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id INTEGER,
      details TEXT DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sale_date);
    CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id);
    CREATE INDEX IF NOT EXISTS idx_purchases_date ON purchases(purchase_date);
    CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON purchases(supplier_id);
    CREATE INDEX IF NOT EXISTS idx_customer_ledger_cid ON customer_ledger(customer_id, entry_date, id);
    CREATE INDEX IF NOT EXISTS idx_supplier_ledger_sid ON supplier_ledger(supplier_id, entry_date, id);
    CREATE INDEX IF NOT EXISTS idx_stock_movements_cat ON stock_movements(category_id, movement_date, id);
    CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(payment_date, party_type);
    CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
    CREATE INDEX IF NOT EXISTS idx_returns_date ON returns(return_date, return_type);
  `;
}

async function seedSystemDefaults(db: DbClient): Promise<void> {
  const now = timestampPKT();

  const settingsRow = await db.get("SELECT id FROM business_settings WHERE id = 1");
  if (!settingsRow) {
    await db.run(
      "INSERT INTO business_settings (id, updated_at) VALUES (1, ?) ON CONFLICT (id) DO NOTHING",
      [now]
    );
  }

  const userCountRow = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM users");
  if (!userCountRow || Number(userCountRow.c) === 0) {
    const adminHash = hashPasswordSync("admin123");
    const staffHash = hashPasswordSync("staff123");
    const allModules = JSON.stringify([
      "dashboard", "sales", "customers", "customer_payments", "customer_ledgers",
      "purchases", "suppliers", "supplier_payments", "inventory", "stock_adjustments",
      "returns", "expenses", "reports", "settings",
    ]);
    const staffModules = JSON.stringify([
      "dashboard", "sales", "customers", "customer_payments", "customer_ledgers",
      "inventory", "returns", "expenses",
    ]);

    await db.run(
      `INSERT INTO users (username, email, full_name, password_hash, role, permissions, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'admin', ?, 1, ?, ?)
       ON CONFLICT (username) DO NOTHING`,
      ["admin", "admin@eggdist.pk", "Business Owner (Admin)", adminHash, allModules, now, now]
    );
    await db.run(
      `INSERT INTO users (username, email, full_name, password_hash, role, permissions, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'staff', ?, 1, ?, ?)
       ON CONFLICT (username) DO NOTHING`,
      ["staff", "staff@eggdist.pk", "Sales Counter Staff", staffHash, staffModules, now, now]
    );
  }

  const catCountRow = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM egg_categories");
  if (!catCountRow || Number(catCountRow.c) === 0) {
    const defaultCats = [
      { name: "Small Eggs", urdu: "چھوٹے انڈے", desc: "Standard small grade farm eggs", buyTray: 600, sellTray: 650, order: 1 },
      { name: "Medium Eggs", urdu: "درمیانے انڈے", desc: "Medium grade farm eggs", buyTray: 650, sellTray: 700, order: 2 },
      { name: "Large Eggs", urdu: "بڑے انڈے", desc: "Large grade farm eggs", buyTray: 700, sellTray: 750, order: 3 },
      { name: "Jumbo Eggs", urdu: "جمبو انڈے", desc: "Extra large / jumbo grade eggs", buyTray: 760, sellTray: 820, order: 4 },
      { name: "Desi Eggs", urdu: "دیسی انڈے", desc: "Organic / Desi village eggs", buyTray: 1050, sellTray: 1200, order: 5 },
    ];
    for (const c of defaultCats) {
      const avgEggCost = Math.round((c.buyTray / 30) * 10000) / 10000;
      const existing = await db.get<{ id: number }>("SELECT id FROM egg_categories WHERE name = ?", [c.name]);
      if (existing) continue;
      const catId = await db.insert(
        `INSERT INTO egg_categories (
          name, urdu_name, description, tray_eggs, carton_trays,
          default_purchase_rate_tray, default_selling_rate_tray,
          low_stock_threshold_eggs, current_stock_eggs, avg_cost_per_egg,
          is_active, sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, 30, 12, ?, ?, 360, 0, ?, 1, ?, ?, ?)`,
        [c.name, c.urdu, c.desc, c.buyTray, c.sellTray, avgEggCost, c.order, now, now]
      );
      const units: Array<{ u: "carton" | "tray" | "dozen" | "piece"; eggs: number; label: string }> = [
        { u: "carton", eggs: 360, label: "Carton" },
        { u: "tray", eggs: 30, label: "Tray" },
        { u: "dozen", eggs: 12, label: "Dozen" },
        { u: "piece", eggs: 1, label: "Piece" },
      ];
      for (const unit of units) {
        const buyRate = Math.round((c.buyTray / 30) * unit.eggs * 100) / 100;
        const sellRate = Math.round((c.sellTray / 30) * unit.eggs * 100) / 100;
        await db.run(
          `INSERT INTO products (category_id, name, unit_type, eggs_per_unit, purchase_rate, selling_rate, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
           ON CONFLICT (category_id, unit_type) DO NOTHING`,
          [catId, `${c.name} (${unit.label})`, unit.u, unit.eggs, buyRate, sellRate, now, now]
        );
      }
    }
  }
}

async function getRootDb(): Promise<DbClient> {
  const pgUrl = getPostgresUrl();

  if (pgUrl) {
    if (!globalThis.__eggPgPool || globalThis.__eggPgUrl !== pgUrl) {
      const isLocal = /localhost|127\.0\.0\.1/i.test(pgUrl);
      globalThis.__eggPgPool = new Pool({
        connectionString: pgUrl,
        ssl: isLocal ? false : { rejectUnauthorized: false },
        max: 5,
        idleTimeoutMillis: 10000,
        connectionTimeoutMillis: 15000,
      });
      globalThis.__eggPgUrl = pgUrl;
      globalThis.__eggDbInitPromise = undefined;
    }

    const wrapper = createPgWrapper(globalThis.__eggPgPool);
    if (!globalThis.__eggDbInitPromise || globalThis.__eggDbInitKey !== pgUrl) {
      globalThis.__eggDbInitKey = pgUrl;
      globalThis.__eggDbInitPromise = (async () => {
        await wrapper.exec(buildSchemaSql("postgres"));
        await seedSystemDefaults(wrapper);
      })().catch((err) => {
        globalThis.__eggDbInitPromise = undefined;
        throw err;
      });
    }
    await globalThis.__eggDbInitPromise;
    return wrapper;
  }

  // SQLite fallback (local data/egg-sales.db, or /tmp/egg-sales.db on Vercel when DATABASE_URL is not set)
  const dbPath = getDbPath();
  if (!globalThis.__eggSqliteDb || globalThis.__eggSqlitePath !== dbPath) {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const { DatabaseSync } = await import("node:sqlite");
    globalThis.__eggSqliteDb = new DatabaseSync(dbPath);
    globalThis.__eggSqlitePath = dbPath;
    globalThis.__eggDbInitPromise = undefined;
  }

  const wrapper = createSqliteWrapper(globalThis.__eggSqliteDb);
  if (!globalThis.__eggDbInitPromise || globalThis.__eggDbInitKey !== dbPath) {
    globalThis.__eggDbInitKey = dbPath;
    globalThis.__eggDbInitPromise = (async () => {
      await wrapper.exec(buildSchemaSql("sqlite"));
      await seedSystemDefaults(wrapper);
    })().catch((err) => {
      globalThis.__eggDbInitPromise = undefined;
      throw err;
    });
  }
  await globalThis.__eggDbInitPromise;
  return wrapper;
}

/** Returns the active transactional DbClient if inside withTransaction, otherwise the pooled/root DbClient */
export async function getDb(): Promise<DbClient> {
  const store = txStorage.getStore();
  if (store) return store.client;
  return getRootDb();
}

export async function closeDb(): Promise<void> {
  if (globalThis.__eggPgPool) {
    await globalThis.__eggPgPool.end().catch(() => {});
    globalThis.__eggPgPool = undefined;
    globalThis.__eggPgUrl = undefined;
  }
  if (globalThis.__eggSqliteDb) {
    try {
      globalThis.__eggSqliteDb.close();
    } catch {
      // ignore
    }
    globalThis.__eggSqliteDb = undefined;
    globalThis.__eggSqlitePath = undefined;
  }
  globalThis.__eggDbInitPromise = undefined;
  globalThis.__eggDbInitKey = undefined;
}

/**
 * Runs an atomic ACID database transaction on both PostgreSQL (PoolClient) and SQLite.
 * Automatically handles nested transactions via SAVEPOINT using AsyncLocalStorage.
 */
export async function withTransaction<T>(fn: (db: DbClient) => Promise<T>): Promise<T> {
  const existing = txStorage.getStore();
  if (existing) {
    const sp = `sp_${existing.depth}`;
    await existing.client.exec(`SAVEPOINT ${sp}`);
    return txStorage.run({ client: existing.client, depth: existing.depth + 1 }, async () => {
      try {
        const result = await fn(existing.client);
        await existing.client.exec(`RELEASE SAVEPOINT ${sp}`);
        return result;
      } catch (err) {
        try {
          await existing.client.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
          await existing.client.exec(`RELEASE SAVEPOINT ${sp}`);
        } catch {
          // ignore
        }
        throw err;
      }
    });
  }

  const root = await getRootDb();
  if (root.dialect === "postgres" && globalThis.__eggPgPool) {
    const pgClient = await globalThis.__eggPgPool.connect();
    const txDb = createPgWrapper(pgClient);
    await pgClient.query("BEGIN");
    try {
      const result = await txStorage.run({ client: txDb, depth: 1 }, () => fn(txDb));
      await pgClient.query("COMMIT");
      return result;
    } catch (err) {
      try {
        await pgClient.query("ROLLBACK");
      } catch {
        // ignore
      }
      throw err;
    } finally {
      pgClient.release();
    }
  }

  // SQLite transaction
  await root.exec("BEGIN IMMEDIATE");
  try {
    const result = await txStorage.run({ client: root, depth: 1 }, () => fn(root));
    await root.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      await root.exec("ROLLBACK");
    } catch {
      // ignore
    }
    throw err;
  }
}
