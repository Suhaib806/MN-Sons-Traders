import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { timestampPKT } from "./pkt";

declare global {
  // eslint-disable-next-line no-var
  var __eggDbInstance: DatabaseSync | undefined;
  // eslint-disable-next-line no-var
  var __eggDbPath: string | undefined;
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

export function getDbPath(): string {
  if (process.env.EGG_DB_PATH) {
    return path.resolve(process.env.EGG_DB_PATH);
  }
  return path.join(process.cwd(), "data", "egg-sales.db");
}

function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = DELETE;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      urdu_name TEXT DEFAULT '',
      description TEXT DEFAULT '',
      tray_eggs INTEGER NOT NULL DEFAULT 30,
      carton_trays INTEGER NOT NULL DEFAULT 12,
      default_purchase_rate_tray REAL NOT NULL DEFAULT 0,
      default_selling_rate_tray REAL NOT NULL DEFAULT 0,
      low_stock_threshold_eggs INTEGER NOT NULL DEFAULT 360,
      current_stock_eggs INTEGER NOT NULL DEFAULT 0,
      avg_cost_per_egg REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL REFERENCES egg_categories(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      unit_type TEXT NOT NULL CHECK (unit_type IN ('carton', 'tray', 'dozen', 'piece')),
      eggs_per_unit INTEGER NOT NULL,
      purchase_rate REAL NOT NULL DEFAULT 0,
      selling_rate REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(category_id, unit_type)
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      business_name TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      address TEXT DEFAULT '',
      city TEXT DEFAULT '',
      opening_balance REAL NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shop_name TEXT NOT NULL,
      owner_name TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      address TEXT DEFAULT '',
      area TEXT DEFAULT '',
      city TEXT DEFAULT '',
      opening_balance REAL NOT NULL DEFAULT 0,
      credit_limit REAL NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT NOT NULL UNIQUE,
      purchase_date TEXT NOT NULL,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
      total_eggs INTEGER NOT NULL DEFAULT 0,
      subtotal REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      additional_expenses REAL NOT NULL DEFAULT 0,
      final_amount REAL NOT NULL DEFAULT 0,
      amount_paid REAL NOT NULL DEFAULT 0,
      remaining_balance REAL NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
      notes TEXT DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
      category_id INTEGER NOT NULL REFERENCES egg_categories(id),
      cartons INTEGER NOT NULL DEFAULT 0,
      trays INTEGER NOT NULL DEFAULT 0,
      dozens INTEGER NOT NULL DEFAULT 0,
      pieces INTEGER NOT NULL DEFAULT 0,
      total_eggs INTEGER NOT NULL,
      rate_unit TEXT NOT NULL CHECK (rate_unit IN ('carton', 'tray', 'dozen', 'piece')),
      purchase_rate REAL NOT NULL,
      line_total REAL NOT NULL,
      cost_per_egg REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT NOT NULL UNIQUE,
      sale_date TEXT NOT NULL,
      sale_time TEXT NOT NULL,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      total_eggs INTEGER NOT NULL DEFAULT 0,
      subtotal REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      grand_total REAL NOT NULL DEFAULT 0,
      previous_balance REAL NOT NULL DEFAULT 0,
      total_payable REAL NOT NULL DEFAULT 0,
      amount_received REAL NOT NULL DEFAULT 0,
      remaining_balance REAL NOT NULL DEFAULT 0,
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
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      category_id INTEGER NOT NULL REFERENCES egg_categories(id),
      quantity REAL NOT NULL,
      unit TEXT NOT NULL CHECK (unit IN ('carton', 'tray', 'dozen', 'piece')),
      eggs_per_unit INTEGER NOT NULL,
      total_eggs INTEGER NOT NULL,
      rate_per_unit REAL NOT NULL,
      line_total REAL NOT NULL,
      unit_cost_per_egg REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_number TEXT NOT NULL UNIQUE,
      party_type TEXT NOT NULL CHECK (party_type IN ('customer', 'supplier')),
      customer_id INTEGER REFERENCES customers(id),
      supplier_id INTEGER REFERENCES suppliers(id),
      sale_id INTEGER REFERENCES sales(id),
      purchase_id INTEGER REFERENCES purchases(id),
      payment_date TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      reference_number TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customer_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      entry_date TEXT NOT NULL,
      transaction_type TEXT NOT NULL,
      reference_id INTEGER,
      reference_number TEXT DEFAULT '',
      description TEXT NOT NULL,
      debit REAL NOT NULL DEFAULT 0,
      credit REAL NOT NULL DEFAULT 0,
      running_balance REAL NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS supplier_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
      entry_date TEXT NOT NULL,
      transaction_type TEXT NOT NULL,
      reference_id INTEGER,
      reference_number TEXT DEFAULT '',
      description TEXT NOT NULL,
      debit REAL NOT NULL DEFAULT 0,
      credit REAL NOT NULL DEFAULT 0,
      running_balance REAL NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL REFERENCES egg_categories(id),
      movement_date TEXT NOT NULL,
      movement_type TEXT NOT NULL,
      quantity_eggs INTEGER NOT NULL,
      balance_after_eggs INTEGER NOT NULL,
      unit_cost_per_egg REAL NOT NULL DEFAULT 0,
      reference_type TEXT DEFAULT '',
      reference_id INTEGER,
      reference_number TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stock_adjustments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL REFERENCES egg_categories(id),
      adjustment_date TEXT NOT NULL,
      adjustment_type TEXT NOT NULL CHECK (adjustment_type IN ('opening', 'add', 'subtract', 'damage')),
      cartons INTEGER NOT NULL DEFAULT 0,
      trays INTEGER NOT NULL DEFAULT 0,
      dozens INTEGER NOT NULL DEFAULT 0,
      pieces INTEGER NOT NULL DEFAULT 0,
      quantity_eggs INTEGER NOT NULL,
      unit_cost_per_egg REAL NOT NULL DEFAULT 0,
      total_cost REAL NOT NULL DEFAULT 0,
      reason TEXT NOT NULL,
      notes TEXT DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS returns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      return_number TEXT NOT NULL UNIQUE,
      return_type TEXT NOT NULL CHECK (return_type IN ('customer_return', 'supplier_return', 'damaged', 'expired')),
      return_date TEXT NOT NULL,
      customer_id INTEGER REFERENCES customers(id),
      supplier_id INTEGER REFERENCES suppliers(id),
      original_sale_id INTEGER REFERENCES sales(id),
      original_purchase_id INTEGER REFERENCES purchases(id),
      category_id INTEGER NOT NULL REFERENCES egg_categories(id),
      quantity REAL NOT NULL,
      unit TEXT NOT NULL CHECK (unit IN ('carton', 'tray', 'dozen', 'piece')),
      total_eggs INTEGER NOT NULL,
      is_saleable INTEGER NOT NULL DEFAULT 0,
      refund_amount REAL NOT NULL DEFAULT 0,
      unit_cost_per_egg REAL NOT NULL DEFAULT 0,
      total_cost REAL NOT NULL DEFAULT 0,
      reason TEXT NOT NULL,
      notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_date TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
  `);

  const now = timestampPKT();

  // Seed singleton business settings
  const settingsRow = db.prepare("SELECT id FROM business_settings WHERE id = 1").get();
  if (!settingsRow) {
    db.prepare(`
      INSERT INTO business_settings (id, updated_at) VALUES (1, ?)
    `).run(now);
  }

  // Seed default admin & staff accounts if no users exist
  const userCount = (db.prepare("SELECT COUNT(*) as c FROM users").get() as { c: number }).c;
  if (userCount === 0) {
    const adminHash = hashPasswordSync("admin123");
    const staffHash = hashPasswordSync("staff123");
    const allModules = JSON.stringify([
      "dashboard", "sales", "customers", "customer_payments", "customer_ledgers",
      "purchases", "suppliers", "supplier_payments", "inventory", "stock_adjustments",
      "returns", "expenses", "reports", "settings"
    ]);
    const staffModules = JSON.stringify([
      "dashboard", "sales", "customers", "customer_payments", "customer_ledgers",
      "inventory", "returns", "expenses"
    ]);
    db.prepare(`
      INSERT INTO users (username, email, full_name, password_hash, role, permissions, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'admin', ?, 1, ?, ?)
    `).run("admin", "admin@eggdist.pk", "Business Owner (Admin)", adminHash, allModules, now, now);

    db.prepare(`
      INSERT INTO users (username, email, full_name, password_hash, role, permissions, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'staff', ?, 1, ?, ?)
    `).run("staff", "staff@eggdist.pk", "Sales Counter Staff", staffHash, staffModules, now, now);
  }

  // Seed default configurable egg categories (with 0 stock — real business starts clean)
  const catCount = (db.prepare("SELECT COUNT(*) as c FROM egg_categories").get() as { c: number }).c;
  if (catCount === 0) {
    const defaultCats = [
      { name: "Small Eggs", urdu: "چھوٹے انڈے", desc: "Standard small grade farm eggs", buyTray: 600, sellTray: 650, order: 1 },
      { name: "Medium Eggs", urdu: "درمیانے انڈے", desc: "Medium grade farm eggs", buyTray: 650, sellTray: 700, order: 2 },
      { name: "Large Eggs", urdu: "بڑے انڈے", desc: "Large grade farm eggs", buyTray: 700, sellTray: 750, order: 3 },
      { name: "Jumbo Eggs", urdu: "جمبو انڈے", desc: "Extra large / jumbo grade eggs", buyTray: 760, sellTray: 820, order: 4 },
      { name: "Desi Eggs", urdu: "دیسی انڈے", desc: "Organic / Desi village eggs", buyTray: 1050, sellTray: 1200, order: 5 },
    ];
    const insertCat = db.prepare(`
      INSERT INTO egg_categories (
        name, urdu_name, description, tray_eggs, carton_trays,
        default_purchase_rate_tray, default_selling_rate_tray,
        low_stock_threshold_eggs, current_stock_eggs, avg_cost_per_egg,
        is_active, sort_order, created_at, updated_at
      ) VALUES (?, ?, ?, 30, 12, ?, ?, 360, 0, ?, 1, ?, ?, ?)
    `);
    const insertProd = db.prepare(`
      INSERT INTO products (category_id, name, unit_type, eggs_per_unit, purchase_rate, selling_rate, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);
    for (const c of defaultCats) {
      const avgEggCost = Math.round((c.buyTray / 30) * 10000) / 10000;
      const res = insertCat.run(c.name, c.urdu, c.desc, c.buyTray, c.sellTray, avgEggCost, c.order, now, now);
      const catId = Number(res.lastInsertRowid);
      const units: Array<{ u: "carton" | "tray" | "dozen" | "piece"; eggs: number; label: string }> = [
        { u: "carton", eggs: 360, label: "Carton" },
        { u: "tray", eggs: 30, label: "Tray" },
        { u: "dozen", eggs: 12, label: "Dozen" },
        { u: "piece", eggs: 1, label: "Piece" },
      ];
      for (const unit of units) {
        const buyRate = Math.round((c.buyTray / 30) * unit.eggs * 100) / 100;
        const sellRate = Math.round((c.sellTray / 30) * unit.eggs * 100) / 100;
        insertProd.run(catId, `${c.name} (${unit.label})`, unit.u, unit.eggs, buyRate, sellRate, now, now);
      }
    }
  }
}

export function getDb(): DatabaseSync {
  const dbPath = getDbPath();
  if (globalThis.__eggDbInstance && globalThis.__eggDbPath === dbPath) {
    return globalThis.__eggDbInstance;
  }

  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  initializeSchema(db);
  globalThis.__eggDbInstance = db;
  globalThis.__eggDbPath = dbPath;
  return db;
}

export function closeDb(): void {
  if (globalThis.__eggDbInstance) {
    try {
      globalThis.__eggDbInstance.close();
    } catch {
      // ignore
    }
    globalThis.__eggDbInstance = undefined;
    globalThis.__eggDbPath = undefined;
  }
}

let txDepth = 0;

export function withTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  if (txDepth === 0) {
    db.exec("BEGIN IMMEDIATE");
    txDepth++;
    try {
      const result = fn(db);
      db.exec("COMMIT");
      txDepth--;
      return result;
    } catch (err) {
      txDepth--;
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  } else {
    const sp = `sp_${txDepth}`;
    db.exec(`SAVEPOINT ${sp}`);
    txDepth++;
    try {
      const result = fn(db);
      db.exec(`RELEASE SAVEPOINT ${sp}`);
      txDepth--;
      return result;
    } catch (err) {
      txDepth--;
      try {
        db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
        db.exec(`RELEASE SAVEPOINT ${sp}`);
      } catch {
        // ignore
      }
      throw err;
    }
  }
}
