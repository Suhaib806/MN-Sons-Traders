import { DatabaseSync } from "node:sqlite";
import { getDb, withTransaction } from "./db";
import { writeAuditLog } from "./auth";
import { addMoney, subMoney, mulMoney, roundMoney, roundRate } from "./money";
import { todayPKT, timePKT, timestampPKT } from "./pkt";
import { combineToEggs, eggsPerUnit, toIndividualEggs, type EggUnit, type UnitConfig } from "./units";

export interface Actor {
  id: number;
  username: string;
}

export interface BusinessSettingsRow {
  id: number;
  business_name: string;
  business_logo: string;
  business_address: string;
  phone: string;
  currency: string;
  invoice_prefix: string;
  purchase_prefix: string;
  next_invoice_number: number;
  next_purchase_number: number;
  next_payment_number: number;
  next_return_number: number;
  default_tray_eggs: number;
  default_carton_trays: number;
  low_stock_threshold_eggs: number;
  allow_negative_stock_override: number;
  payment_methods: string;
  expense_categories: string;
  date_format: string;
  timezone: string;
  language: string;
  receipt_footer: string;
  updated_at: string;
}

export function getSettings(db: DatabaseSync = getDb()): BusinessSettingsRow {
  return db.prepare("SELECT * FROM business_settings WHERE id = 1").get() as unknown as BusinessSettingsRow;
}

export function getCategoryUnitConfig(
  categoryId: number,
  db: DatabaseSync = getDb()
): UnitConfig & {
  id: number;
  name: string;
  current_stock_eggs: number;
  avg_cost_per_egg: number;
  default_selling_rate_tray: number;
  default_purchase_rate_tray: number;
  low_stock_threshold_eggs: number;
} {
  const row = db
    .prepare(
      `SELECT id, name, tray_eggs, carton_trays, current_stock_eggs, avg_cost_per_egg,
              default_selling_rate_tray, default_purchase_rate_tray, low_stock_threshold_eggs
       FROM egg_categories WHERE id = ?`
    )
    .get(categoryId) as
    | {
        id: number;
        name: string;
        tray_eggs: number;
        carton_trays: number;
        current_stock_eggs: number;
        avg_cost_per_egg: number;
        default_selling_rate_tray: number;
        default_purchase_rate_tray: number;
        low_stock_threshold_eggs: number;
      }
    | undefined;
  if (!row) {
    throw new Error(`Egg category #${categoryId} not found.`);
  }
  return {
    id: row.id,
    name: row.name,
    trayEggs: row.tray_eggs,
    cartonTrays: row.carton_trays,
    current_stock_eggs: row.current_stock_eggs,
    avg_cost_per_egg: row.avg_cost_per_egg,
    default_selling_rate_tray: row.default_selling_rate_tray,
    default_purchase_rate_tray: row.default_purchase_rate_tray,
    low_stock_threshold_eggs: row.low_stock_threshold_eggs,
  };
}

/** Generate unique sequential document number inside a transaction */
export function generateNextNumber(
  db: DatabaseSync,
  type: "invoice" | "purchase" | "payment" | "return"
): string {
  const settings = getSettings(db);
  if (type === "invoice") {
    let num = settings.next_invoice_number;
    let candidate = `${settings.invoice_prefix}-${num}`;
    while (db.prepare("SELECT 1 FROM sales WHERE invoice_number = ?").get(candidate)) {
      num++;
      candidate = `${settings.invoice_prefix}-${num}`;
    }
    db.prepare("UPDATE business_settings SET next_invoice_number = ?, updated_at = ? WHERE id = 1").run(
      num + 1,
      timestampPKT()
    );
    return candidate;
  }
  if (type === "purchase") {
    let num = settings.next_purchase_number;
    let candidate = `${settings.purchase_prefix}-${num}`;
    while (db.prepare("SELECT 1 FROM purchases WHERE invoice_number = ?").get(candidate)) {
      num++;
      candidate = `${settings.purchase_prefix}-${num}`;
    }
    db.prepare("UPDATE business_settings SET next_purchase_number = ?, updated_at = ? WHERE id = 1").run(
      num + 1,
      timestampPKT()
    );
    return candidate;
  }
  if (type === "payment") {
    let num = settings.next_payment_number;
    let candidate = `PAY-${num}`;
    while (db.prepare("SELECT 1 FROM payments WHERE receipt_number = ?").get(candidate)) {
      num++;
      candidate = `PAY-${num}`;
    }
    db.prepare("UPDATE business_settings SET next_payment_number = ?, updated_at = ? WHERE id = 1").run(
      num + 1,
      timestampPKT()
    );
    return candidate;
  }
  let num = settings.next_return_number;
  let candidate = `RET-${num}`;
  while (db.prepare("SELECT 1 FROM returns WHERE return_number = ?").get(candidate)) {
    num++;
    candidate = `RET-${num}`;
  }
  db.prepare("UPDATE business_settings SET next_return_number = ?, updated_at = ? WHERE id = 1").run(
    num + 1,
    timestampPKT()
  );
  return candidate;
}

/** Calculate exact customer balance directly from customer_ledger */
export function getCustomerBalance(customerId: number, db: DatabaseSync = getDb()): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(debit), 0) AS total_debit, COALESCE(SUM(credit), 0) AS total_credit
       FROM customer_ledger WHERE customer_id = ?`
    )
    .get(customerId) as { total_debit: number; total_credit: number };
  return subMoney(row.total_debit || 0, row.total_credit || 0);
}

/** Calculate exact supplier payable balance directly from supplier_ledger */
export function getSupplierBalance(supplierId: number, db: DatabaseSync = getDb()): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(credit), 0) AS total_credit, COALESCE(SUM(debit), 0) AS total_debit
       FROM supplier_ledger WHERE supplier_id = ?`
    )
    .get(supplierId) as { total_credit: number; total_debit: number };
  return subMoney(row.total_credit || 0, row.total_debit || 0);
}

/** Recompute chronological running_balance on customer_ledger */
export function recalculateCustomerLedger(customerId: number, db: DatabaseSync = getDb()): number {
  const rows = db
    .prepare(
      `SELECT id, debit, credit FROM customer_ledger
       WHERE customer_id = ?
       ORDER BY entry_date ASC, id ASC`
    )
    .all(customerId) as Array<{ id: number; debit: number; credit: number }>;

  let running = 0;
  const upd = db.prepare("UPDATE customer_ledger SET running_balance = ? WHERE id = ?");
  for (const r of rows) {
    running = subMoney(addMoney(running, r.debit), r.credit);
    upd.run(running, r.id);
  }
  return running;
}

/** Recompute chronological running_balance on supplier_ledger */
export function recalculateSupplierLedger(supplierId: number, db: DatabaseSync = getDb()): number {
  const rows = db
    .prepare(
      `SELECT id, debit, credit FROM supplier_ledger
       WHERE supplier_id = ?
       ORDER BY entry_date ASC, id ASC`
    )
    .all(supplierId) as Array<{ id: number; debit: number; credit: number }>;

  let running = 0;
  const upd = db.prepare("UPDATE supplier_ledger SET running_balance = ? WHERE id = ?");
  for (const r of rows) {
    running = subMoney(addMoney(running, r.credit), r.debit);
    upd.run(running, r.id);
  }
  return running;
}

/** Append entry to customer_ledger and recalculate running balances */
export function addCustomerLedgerEntry(
  db: DatabaseSync,
  params: {
    customerId: number;
    entryDate: string;
    transactionType: string;
    referenceId?: number | null;
    referenceNumber?: string;
    description: string;
    debit?: number;
    credit?: number;
    isDemo?: number;
    createdBy?: number | null;
  }
): number {
  const debit = roundMoney(params.debit || 0);
  const credit = roundMoney(params.credit || 0);
  db.prepare(`
    INSERT INTO customer_ledger (
      customer_id, entry_date, transaction_type, reference_id, reference_number,
      description, debit, credit, running_balance, is_demo, created_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
  `).run(
    params.customerId,
    params.entryDate,
    params.transactionType,
    params.referenceId ?? null,
    params.referenceNumber || "",
    params.description,
    debit,
    credit,
    params.isDemo ?? 0,
    params.createdBy ?? null,
    timestampPKT()
  );
  return recalculateCustomerLedger(params.customerId, db);
}

/** Append entry to supplier_ledger and recalculate running balances */
export function addSupplierLedgerEntry(
  db: DatabaseSync,
  params: {
    supplierId: number;
    entryDate: string;
    transactionType: string;
    referenceId?: number | null;
    referenceNumber?: string;
    description: string;
    debit?: number;
    credit?: number;
    isDemo?: number;
    createdBy?: number | null;
  }
): number {
  const debit = roundMoney(params.debit || 0);
  const credit = roundMoney(params.credit || 0);
  db.prepare(`
    INSERT INTO supplier_ledger (
      supplier_id, entry_date, transaction_type, reference_id, reference_number,
      description, debit, credit, running_balance, is_demo, created_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
  `).run(
    params.supplierId,
    params.entryDate,
    params.transactionType,
    params.referenceId ?? null,
    params.referenceNumber || "",
    params.description,
    debit,
    credit,
    params.isDemo ?? 0,
    params.createdBy ?? null,
    timestampPKT()
  );
  return recalculateSupplierLedger(params.supplierId, db);
}

/**
 * Atomic stock movement writer + weighted average cost updater.
 * Ensures current_stock_eggs always matches sum of stock_movements.
 */
export function recordStockMovement(
  db: DatabaseSync,
  params: {
    categoryId: number;
    movementDate: string;
    movementType: string;
    quantityEggs: number; // positive for stock IN, negative for stock OUT
    unitCostPerEgg?: number;
    updateAvgCost?: boolean;
    referenceType?: string;
    referenceId?: number | null;
    referenceNumber?: string;
    notes?: string;
    isDemo?: number;
    createdBy?: number | null;
  }
): { newStockEggs: number; avgCostPerEgg: number } {
  const cat = getCategoryUnitConfig(params.categoryId, db);
  const oldStock = cat.current_stock_eggs;
  const newStock = oldStock + Math.round(params.quantityEggs);

  let newAvgCost = cat.avg_cost_per_egg;
  const incomingCost = params.unitCostPerEgg ?? cat.avg_cost_per_egg;

  // Weighted average cost update on positive incoming stock with cost
  if (params.updateAvgCost && params.quantityEggs > 0 && incomingCost > 0) {
    if (oldStock <= 0) {
      newAvgCost = roundRate(incomingCost);
    } else {
      const oldVal = oldStock * cat.avg_cost_per_egg;
      const inVal = params.quantityEggs * incomingCost;
      newAvgCost = roundRate((oldVal + inVal) / (oldStock + params.quantityEggs));
    }
  }

  db.prepare(`
    UPDATE egg_categories
    SET current_stock_eggs = ?, avg_cost_per_egg = ?, updated_at = ?
    WHERE id = ?
  `).run(newStock, newAvgCost, timestampPKT(), params.categoryId);

  db.prepare(`
    INSERT INTO stock_movements (
      category_id, movement_date, movement_type, quantity_eggs, balance_after_eggs,
      unit_cost_per_egg, reference_type, reference_id, reference_number,
      notes, is_demo, created_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.categoryId,
    params.movementDate,
    params.movementType,
    Math.round(params.quantityEggs),
    newStock,
    roundRate(incomingCost),
    params.referenceType || "",
    params.referenceId ?? null,
    params.referenceNumber || "",
    params.notes || "",
    params.isDemo ?? 0,
    params.createdBy ?? null,
    timestampPKT()
  );

  return { newStockEggs: newStock, avgCostPerEgg: newAvgCost };
}

/* ============================================================================
   SUPPLIERS & CUSTOMERS CREATION (WITH OPENING BALANCE LEDGER ENTRY)
   ============================================================================ */

export function createSupplier(
  data: {
    name: string;
    business_name?: string;
    phone?: string;
    address?: string;
    city?: string;
    opening_balance?: number;
    notes?: string;
    is_demo?: number;
  },
  actor: Actor
): number {
  return withTransaction((db) => {
    const now = timestampPKT();
    const opening = roundMoney(data.opening_balance || 0);
    const res = db
      .prepare(
        `INSERT INTO suppliers (
          name, business_name, phone, address, city, opening_balance, notes, is_active, is_demo, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
      )
      .run(
        data.name.trim(),
        data.business_name?.trim() || "",
        data.phone?.trim() || "",
        data.address?.trim() || "",
        data.city?.trim() || "",
        opening,
        data.notes?.trim() || "",
        data.is_demo ?? 0,
        now,
        now
      );
    const supplierId = Number(res.lastInsertRowid);

    if (opening !== 0) {
      addSupplierLedgerEntry(db, {
        supplierId,
        entryDate: todayPKT(),
        transactionType: "opening_balance",
        referenceId: supplierId,
        referenceNumber: `OB-SUP-${supplierId}`,
        description: "Opening Balance",
        credit: opening > 0 ? opening : 0,
        debit: opening < 0 ? Math.abs(opening) : 0,
        isDemo: data.is_demo ?? 0,
        createdBy: actor.id,
      });
    }

    writeAuditLog({
      userId: actor.id,
      username: actor.username,
      action: "CREATE_SUPPLIER",
      entityType: "supplier",
      entityId: supplierId,
      details: { name: data.name, opening_balance: opening },
    });

    return supplierId;
  });
}

export function createCustomer(
  data: {
    shop_name: string;
    owner_name?: string;
    phone?: string;
    address?: string;
    area?: string;
    city?: string;
    opening_balance?: number;
    credit_limit?: number;
    notes?: string;
    is_demo?: number;
  },
  actor: Actor
): number {
  return withTransaction((db) => {
    const now = timestampPKT();
    const opening = roundMoney(data.opening_balance || 0);
    const creditLimit = roundMoney(data.credit_limit || 0);
    const res = db
      .prepare(
        `INSERT INTO customers (
          shop_name, owner_name, phone, address, area, city, opening_balance, credit_limit, notes, is_active, is_demo, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
      )
      .run(
        data.shop_name.trim(),
        data.owner_name?.trim() || "",
        data.phone?.trim() || "",
        data.address?.trim() || "",
        data.area?.trim() || "",
        data.city?.trim() || "",
        opening,
        creditLimit,
        data.notes?.trim() || "",
        data.is_demo ?? 0,
        now,
        now
      );
    const customerId = Number(res.lastInsertRowid);

    if (opening !== 0) {
      addCustomerLedgerEntry(db, {
        customerId,
        entryDate: todayPKT(),
        transactionType: "opening_balance",
        referenceId: customerId,
        referenceNumber: `OB-CUS-${customerId}`,
        description: "Opening Balance",
        debit: opening > 0 ? opening : 0,
        credit: opening < 0 ? Math.abs(opening) : 0,
        isDemo: data.is_demo ?? 0,
        createdBy: actor.id,
      });
    }

    writeAuditLog({
      userId: actor.id,
      username: actor.username,
      action: "CREATE_CUSTOMER",
      entityType: "customer",
      entityId: customerId,
      details: { shop_name: data.shop_name, opening_balance: opening },
    });

    return customerId;
  });
}

/* ============================================================================
   PURCHASE CREATION & CANCELLATION
   ============================================================================ */

export interface PurchaseItemInput {
  category_id: number;
  cartons?: number;
  trays?: number;
  dozens?: number;
  pieces?: number;
  rate_unit: EggUnit;
  purchase_rate: number;
}

export interface CreatePurchaseInput {
  purchase_date?: string;
  supplier_id: number;
  items: PurchaseItemInput[];
  discount?: number;
  additional_expenses?: number;
  amount_paid?: number;
  payment_method?: string;
  notes?: string;
  is_demo?: number;
}

export function createPurchase(input: CreatePurchaseInput, actor: Actor) {
  return withTransaction((db) => {
    if (!input.items || input.items.length === 0) {
      throw new Error("At least one egg category item is required for a purchase.");
    }

    const supplier = db
      .prepare("SELECT id, name, business_name FROM suppliers WHERE id = ?")
      .get(input.supplier_id) as { id: number; name: string; business_name: string } | undefined;
    if (!supplier) {
      throw new Error("Selected supplier does not exist.");
    }

    const purchaseDate = input.purchase_date || todayPKT();
    const invoiceNumber = generateNextNumber(db, "purchase");
    const now = timestampPKT();

    let totalEggsAll = 0;
    let subtotal = 0;

    const computedItems = input.items.map((item) => {
      const cat = getCategoryUnitConfig(item.category_id, db);
      const cartons = Math.max(0, Math.floor(item.cartons || 0));
      const trays = Math.max(0, Math.floor(item.trays || 0));
      const dozens = Math.max(0, Math.floor(item.dozens || 0));
      const pieces = Math.max(0, Math.floor(item.pieces || 0));
      const itemEggs = combineToEggs({ cartons, trays, dozens, pieces }, cat);
      if (itemEggs <= 0) {
        throw new Error(`Quantity must be greater than zero for ${cat.name}.`);
      }
      const rate = roundMoney(item.purchase_rate);
      if (rate < 0) {
        throw new Error(`Purchase rate cannot be negative for ${cat.name}.`);
      }
      const unitSize = eggsPerUnit(item.rate_unit, cat);
      const qtyInRateUnit = itemEggs / unitSize;
      const lineTotal = mulMoney(rate, qtyInRateUnit);

      totalEggsAll += itemEggs;
      subtotal = addMoney(subtotal, lineTotal);

      return {
        category_id: cat.id,
        category_name: cat.name,
        cartons,
        trays,
        dozens,
        pieces,
        total_eggs: itemEggs,
        rate_unit: item.rate_unit,
        purchase_rate: rate,
        line_total: lineTotal,
      };
    });

    const discount = roundMoney(Math.max(0, input.discount || 0));
    const additionalExpenses = roundMoney(Math.max(0, input.additional_expenses || 0));
    const finalAmount = Math.max(0, addMoney(subMoney(subtotal, discount), additionalExpenses));
    const amountPaid = roundMoney(Math.max(0, input.amount_paid || 0));
    const remainingBalance = subMoney(finalAmount, amountPaid);
    const paymentMethod = input.payment_method || "Cash";

    // Allocate net cost (after discount & additional expenses) proportionally across total eggs for true landed cost per egg
    const netAdjustment = subMoney(additionalExpenses, discount);

    const res = db
      .prepare(
        `INSERT INTO purchases (
          invoice_number, purchase_date, supplier_id, total_eggs, subtotal,
          discount, additional_expenses, final_amount, amount_paid, remaining_balance,
          payment_method, status, notes, is_demo, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`
      )
      .run(
        invoiceNumber,
        purchaseDate,
        supplier.id,
        totalEggsAll,
        subtotal,
        discount,
        additionalExpenses,
        finalAmount,
        amountPaid,
        remainingBalance,
        paymentMethod,
        input.notes?.trim() || "",
        input.is_demo ?? 0,
        actor.id,
        now,
        now
      );
    const purchaseId = Number(res.lastInsertRowid);

    const insertItem = db.prepare(`
      INSERT INTO purchase_items (
        purchase_id, category_id, cartons, trays, dozens, pieces,
        total_eggs, rate_unit, purchase_rate, line_total, cost_per_egg
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const ci of computedItems) {
      const share = totalEggsAll > 0 ? (ci.total_eggs / totalEggsAll) * netAdjustment : 0;
      const landedLineCost = Math.max(0, ci.line_total + share);
      const costPerEgg = roundRate(landedLineCost / ci.total_eggs);

      insertItem.run(
        purchaseId,
        ci.category_id,
        ci.cartons,
        ci.trays,
        ci.dozens,
        ci.pieces,
        ci.total_eggs,
        ci.rate_unit,
        ci.purchase_rate,
        ci.line_total,
        costPerEgg
      );

      // Automatically increase stock & update weighted average cost
      recordStockMovement(db, {
        categoryId: ci.category_id,
        movementDate: purchaseDate,
        movementType: "purchase",
        quantityEggs: ci.total_eggs,
        unitCostPerEgg: costPerEgg,
        updateAvgCost: true,
        referenceType: "purchase",
        referenceId: purchaseId,
        referenceNumber: invoiceNumber,
        notes: `Purchase from ${supplier.name}`,
        isDemo: input.is_demo ?? 0,
        createdBy: actor.id,
      });
    }

    // Add purchase to supplier ledger (Credit = we owe supplier)
    addSupplierLedgerEntry(db, {
      supplierId: supplier.id,
      entryDate: purchaseDate,
      transactionType: "purchase",
      referenceId: purchaseId,
      referenceNumber: invoiceNumber,
      description: `Egg Purchase (${invoiceNumber})`,
      credit: finalAmount,
      debit: 0,
      isDemo: input.is_demo ?? 0,
      createdBy: actor.id,
    });

    // If paid on purchase, record payment + debit supplier ledger
    if (amountPaid > 0) {
      const receiptNumber = generateNextNumber(db, "payment");
      const payRes = db
        .prepare(
          `INSERT INTO payments (
            receipt_number, party_type, supplier_id, purchase_id, payment_date,
            amount, payment_method, reference_number, notes, status, is_demo, created_by, created_at
          ) VALUES (?, 'supplier', ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
        )
        .run(
          receiptNumber,
          supplier.id,
          purchaseId,
          purchaseDate,
          amountPaid,
          paymentMethod,
          invoiceNumber,
          `Payment with purchase ${invoiceNumber}`,
          input.is_demo ?? 0,
          actor.id,
          now
        );
      const paymentId = Number(payRes.lastInsertRowid);

      addSupplierLedgerEntry(db, {
        supplierId: supplier.id,
        entryDate: purchaseDate,
        transactionType: "payment",
        referenceId: paymentId,
        referenceNumber: receiptNumber,
        description: `Payment on Purchase (${invoiceNumber}) via ${paymentMethod}`,
        debit: amountPaid,
        credit: 0,
        isDemo: input.is_demo ?? 0,
        createdBy: actor.id,
      });
    }

    writeAuditLog({
      userId: actor.id,
      username: actor.username,
      action: "CREATE_PURCHASE",
      entityType: "purchase",
      entityId: purchaseId,
      details: {
        invoice_number: invoiceNumber,
        supplier_id: supplier.id,
        total_eggs: totalEggsAll,
        final_amount: finalAmount,
        amount_paid: amountPaid,
      },
    });

    return {
      id: purchaseId,
      invoice_number: invoiceNumber,
      total_eggs: totalEggsAll,
      subtotal,
      final_amount: finalAmount,
      amount_paid: amountPaid,
      remaining_balance: remainingBalance,
      supplier_balance: getSupplierBalance(supplier.id, db),
    };
  });
}

export function cancelPurchase(purchaseId: number, reason: string, actor: Actor) {
  return withTransaction((db) => {
    const purchase = db
      .prepare("SELECT * FROM purchases WHERE id = ?")
      .get(purchaseId) as Record<string, unknown> | undefined;
    if (!purchase) throw new Error("Purchase not found.");
    if (purchase.status === "cancelled") throw new Error("Purchase is already cancelled.");

    const items = db
      .prepare("SELECT * FROM purchase_items WHERE purchase_id = ?")
      .all(purchaseId) as Array<{ category_id: number; total_eggs: number; cost_per_egg: number }>;

    const today = todayPKT();
    const invNo = String(purchase.invoice_number);

    // Reverse stock
    for (const item of items) {
      recordStockMovement(db, {
        categoryId: item.category_id,
        movementDate: today,
        movementType: "purchase_reversal",
        quantityEggs: -item.total_eggs,
        unitCostPerEgg: item.cost_per_egg,
        referenceType: "purchase_reversal",
        referenceId: purchaseId,
        referenceNumber: invNo,
        notes: `Cancelled purchase ${invNo}: ${reason}`,
        isDemo: Number(purchase.is_demo || 0),
        createdBy: actor.id,
      });
    }

    // Reverse supplier ledger purchase credit (with debit)
    addSupplierLedgerEntry(db, {
      supplierId: Number(purchase.supplier_id),
      entryDate: today,
      transactionType: "purchase_reversal",
      referenceId: purchaseId,
      referenceNumber: invNo,
      description: `Reversal of Cancelled Purchase (${invNo})`,
      debit: Number(purchase.final_amount),
      credit: 0,
      isDemo: Number(purchase.is_demo || 0),
      createdBy: actor.id,
    });

    // Reverse linked upfront payment if any
    const linkedPayments = db
      .prepare("SELECT * FROM payments WHERE purchase_id = ? AND status = 'active'")
      .all(purchaseId) as Array<{ id: number; receipt_number: string; amount: number }>;
    for (const p of linkedPayments) {
      db.prepare("UPDATE payments SET status = 'cancelled' WHERE id = ?").run(p.id);
      addSupplierLedgerEntry(db, {
        supplierId: Number(purchase.supplier_id),
        entryDate: today,
        transactionType: "payment_reversal",
        referenceId: p.id,
        referenceNumber: p.receipt_number,
        description: `Reversal of Payment (${p.receipt_number}) for Cancelled Purchase ${invNo}`,
        credit: p.amount,
        debit: 0,
        isDemo: Number(purchase.is_demo || 0),
        createdBy: actor.id,
      });
    }

    db.prepare("UPDATE purchases SET status = 'cancelled', notes = ?, updated_at = ? WHERE id = ?").run(
      `${purchase.notes ? `${purchase.notes} | ` : ""}Cancelled: ${reason}`,
      timestampPKT(),
      purchaseId
    );

    writeAuditLog({
      userId: actor.id,
      username: actor.username,
      action: "CANCEL_PURCHASE",
      entityType: "purchase",
      entityId: purchaseId,
      details: { invoice_number: invNo, reason },
    });

    return { ok: true };
  });
}

/* ============================================================================
   SALES CREATION, EDITING (WITH REVERSAL), AND CANCELLATION
   ============================================================================ */

export interface SaleItemInput {
  category_id: number;
  quantity: number;
  unit: EggUnit;
  rate_per_unit: number;
}

export interface CreateSaleInput {
  sale_date?: string;
  customer_id: number;
  items: SaleItemInput[];
  discount?: number;
  amount_received?: number;
  payment_method?: string;
  notes?: string;
  override_stock?: boolean;
  is_demo?: number;
}

export function createSale(input: CreateSaleInput, actor: Actor) {
  return withTransaction((db) => {
    if (!input.items || input.items.length === 0) {
      throw new Error("Add at least one egg item to create an invoice.");
    }

    const customer = db
      .prepare("SELECT id, shop_name, credit_limit, is_active FROM customers WHERE id = ?")
      .get(input.customer_id) as
      | { id: number; shop_name: string; credit_limit: number; is_active: number }
      | undefined;
    if (!customer) throw new Error("Selected shop/customer does not exist.");

    const settings = getSettings(db);
    const allowOverride = Boolean(input.override_stock) && Boolean(settings.allow_negative_stock_override);

    const saleDate = input.sale_date || todayPKT();
    const saleTime = timePKT();
    const invoiceNumber = generateNextNumber(db, "invoice");
    const now = timestampPKT();

    // Aggregate requested eggs per category to prevent multi-line over-selling
    const eggsByCat = new Map<number, number>();
    let totalEggsAll = 0;
    let subtotal = 0;

    const computedItems = input.items.map((item) => {
      const cat = getCategoryUnitConfig(item.category_id, db);
      const qty = Number(item.quantity);
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new Error(`Quantity must be greater than zero for ${cat.name}.`);
      }
      const rate = roundMoney(item.rate_per_unit);
      if (rate < 0) {
        throw new Error(`Rate cannot be negative for ${cat.name}.`);
      }
      const perUnit = eggsPerUnit(item.unit, cat);
      const itemEggs = toIndividualEggs(qty, item.unit, cat);
      if (itemEggs <= 0) {
        throw new Error(`Total eggs must be at least 1 for ${cat.name}.`);
      }
      const lineTotal = mulMoney(rate, qty);

      eggsByCat.set(cat.id, (eggsByCat.get(cat.id) || 0) + itemEggs);
      totalEggsAll += itemEggs;
      subtotal = addMoney(subtotal, lineTotal);

      return {
        category_id: cat.id,
        category_name: cat.name,
        quantity: qty,
        unit: item.unit,
        eggs_per_unit: perUnit,
        total_eggs: itemEggs,
        rate_per_unit: rate,
        line_total: lineTotal,
        unit_cost_per_egg: cat.avg_cost_per_egg,
      };
    });

    // Enforce available stock check unless authorized override is enabled
    for (const [catId, neededEggs] of eggsByCat.entries()) {
      const cat = getCategoryUnitConfig(catId, db);
      if (neededEggs > cat.current_stock_eggs && !allowOverride) {
        throw new Error(
          `Insufficient stock for ${cat.name}. Available: ${cat.current_stock_eggs} eggs, Requested: ${neededEggs} eggs. Enable Stock Override in Settings if authorized.`
        );
      }
    }

    const discount = roundMoney(Math.max(0, input.discount || 0));
    const grandTotal = Math.max(0, subMoney(subtotal, discount));
    const previousBalance = getCustomerBalance(customer.id, db);
    const totalPayable = addMoney(previousBalance, grandTotal);
    const amountReceived = roundMoney(Math.max(0, input.amount_received || 0));
    const remainingBalance = subMoney(totalPayable, amountReceived);
    const paymentMethod = input.payment_method || "Cash";

    let paymentStatus: "paid" | "partial" | "unpaid" = "unpaid";
    if (remainingBalance <= 0 || amountReceived >= grandTotal) {
      paymentStatus = "paid";
    } else if (amountReceived > 0) {
      paymentStatus = "partial";
    }

    const res = db
      .prepare(
        `INSERT INTO sales (
          invoice_number, sale_date, sale_time, customer_id, total_eggs,
          subtotal, discount, grand_total, previous_balance, total_payable,
          amount_received, remaining_balance, payment_method, payment_status,
          status, notes, override_stock, is_demo, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`
      )
      .run(
        invoiceNumber,
        saleDate,
        saleTime,
        customer.id,
        totalEggsAll,
        subtotal,
        discount,
        grandTotal,
        previousBalance,
        totalPayable,
        amountReceived,
        remainingBalance,
        paymentMethod,
        paymentStatus,
        input.notes?.trim() || "",
        allowOverride ? 1 : 0,
        input.is_demo ?? 0,
        actor.id,
        now,
        now
      );
    const saleId = Number(res.lastInsertRowid);

    const insertItem = db.prepare(`
      INSERT INTO sale_items (
        sale_id, category_id, quantity, unit, eggs_per_unit,
        total_eggs, rate_per_unit, line_total, unit_cost_per_egg
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const ci of computedItems) {
      insertItem.run(
        saleId,
        ci.category_id,
        ci.quantity,
        ci.unit,
        ci.eggs_per_unit,
        ci.total_eggs,
        ci.rate_per_unit,
        ci.line_total,
        ci.unit_cost_per_egg
      );

      // 1. Automatically deduct sold eggs from stock
      recordStockMovement(db, {
        categoryId: ci.category_id,
        movementDate: saleDate,
        movementType: "sale",
        quantityEggs: -ci.total_eggs,
        unitCostPerEgg: ci.unit_cost_per_egg,
        referenceType: "sale",
        referenceId: saleId,
        referenceNumber: invoiceNumber,
        notes: `Sale to ${customer.shop_name}`,
        isDemo: input.is_demo ?? 0,
        createdBy: actor.id,
      });
    }

    // 2. Add sale to selected shop's ledger (Debit increases balance owed)
    addCustomerLedgerEntry(db, {
      customerId: customer.id,
      entryDate: saleDate,
      transactionType: "sale",
      referenceId: saleId,
      referenceNumber: invoiceNumber,
      description: `Egg Sale (${invoiceNumber})`,
      debit: grandTotal,
      credit: 0,
      isDemo: input.is_demo ?? 0,
      createdBy: actor.id,
    });

    // 3. Record received payment & update customer ledger (Credit reduces balance owed)
    if (amountReceived > 0) {
      const receiptNumber = generateNextNumber(db, "payment");
      const payRes = db
        .prepare(
          `INSERT INTO payments (
            receipt_number, party_type, customer_id, sale_id, payment_date,
            amount, payment_method, reference_number, notes, status, is_demo, created_by, created_at
          ) VALUES (?, 'customer', ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
        )
        .run(
          receiptNumber,
          customer.id,
          saleId,
          saleDate,
          amountReceived,
          paymentMethod,
          invoiceNumber,
          `Payment received on invoice ${invoiceNumber}`,
          input.is_demo ?? 0,
          actor.id,
          now
        );
      const paymentId = Number(payRes.lastInsertRowid);

      addCustomerLedgerEntry(db, {
        customerId: customer.id,
        entryDate: saleDate,
        transactionType: "payment",
        referenceId: paymentId,
        referenceNumber: receiptNumber,
        description: `Payment Received (${invoiceNumber}) via ${paymentMethod}`,
        debit: 0,
        credit: amountReceived,
        isDemo: input.is_demo ?? 0,
        createdBy: actor.id,
      });
    }

    const updatedBalance = getCustomerBalance(customer.id, db);

    writeAuditLog({
      userId: actor.id,
      username: actor.username,
      action: "CREATE_SALE",
      entityType: "sale",
      entityId: saleId,
      details: {
        invoice_number: invoiceNumber,
        customer_id: customer.id,
        total_eggs: totalEggsAll,
        grand_total: grandTotal,
        amount_received: amountReceived,
        remaining_balance: updatedBalance,
      },
    });

    return {
      id: saleId,
      invoice_number: invoiceNumber,
      sale_date: saleDate,
      sale_time: saleTime,
      total_eggs: totalEggsAll,
      subtotal,
      discount,
      grand_total: grandTotal,
      previous_balance: previousBalance,
      total_payable: totalPayable,
      amount_received: amountReceived,
      remaining_balance: updatedBalance,
      payment_status: paymentStatus,
    };
  });
}

/** Cancel a sale by recording proper stock & ledger reversal entries (never hard-deletes) */
export function cancelSale(saleId: number, reason: string, actor: Actor) {
  return withTransaction((db) => {
    const sale = db.prepare("SELECT * FROM sales WHERE id = ?").get(saleId) as
      | Record<string, unknown>
      | undefined;
    if (!sale) throw new Error("Sale invoice not found.");
    if (sale.status === "cancelled") throw new Error("Invoice is already cancelled.");

    const items = db
      .prepare("SELECT * FROM sale_items WHERE sale_id = ?")
      .all(saleId) as Array<{ category_id: number; total_eggs: number; unit_cost_per_egg: number }>;

    const today = todayPKT();
    const invNo = String(sale.invoice_number);

    // Reverse stock deduction (add eggs back)
    for (const item of items) {
      recordStockMovement(db, {
        categoryId: item.category_id,
        movementDate: today,
        movementType: "sale_reversal",
        quantityEggs: item.total_eggs,
        unitCostPerEgg: item.unit_cost_per_egg,
        referenceType: "sale_reversal",
        referenceId: saleId,
        referenceNumber: invNo,
        notes: `Cancelled invoice ${invNo}: ${reason}`,
        isDemo: Number(sale.is_demo || 0),
        createdBy: actor.id,
      });
    }

    // Reverse sale debit in customer ledger with a credit entry
    addCustomerLedgerEntry(db, {
      customerId: Number(sale.customer_id),
      entryDate: today,
      transactionType: "sale_reversal",
      referenceId: saleId,
      referenceNumber: invNo,
      description: `Cancellation / Reversal of Invoice ${invNo}`,
      debit: 0,
      credit: Number(sale.grand_total),
      isDemo: Number(sale.is_demo || 0),
      createdBy: actor.id,
    });

    // Reverse any payment recorded directly on this invoice
    const linkedPayments = db
      .prepare("SELECT * FROM payments WHERE sale_id = ? AND status = 'active'")
      .all(saleId) as Array<{ id: number; receipt_number: string; amount: number }>;
    for (const p of linkedPayments) {
      db.prepare("UPDATE payments SET status = 'cancelled' WHERE id = ?").run(p.id);
      addCustomerLedgerEntry(db, {
        customerId: Number(sale.customer_id),
        entryDate: today,
        transactionType: "payment_reversal",
        referenceId: p.id,
        referenceNumber: p.receipt_number,
        description: `Reversal of Payment (${p.receipt_number}) for Cancelled Invoice ${invNo}`,
        debit: p.amount,
        credit: 0,
        isDemo: Number(sale.is_demo || 0),
        createdBy: actor.id,
      });
    }

    db.prepare("UPDATE sales SET status = 'cancelled', notes = ?, updated_at = ? WHERE id = ?").run(
      `${sale.notes ? `${sale.notes} | ` : ""}Cancelled: ${reason}`,
      timestampPKT(),
      saleId
    );

    writeAuditLog({
      userId: actor.id,
      username: actor.username,
      action: "CANCEL_SALE",
      entityType: "sale",
      entityId: saleId,
      details: { invoice_number: invNo, reason },
    });

    return { ok: true };
  });
}

/**
 * Edit an existing sale invoice atomically:
 * Reverses previous stock & ledger effects first, then applies updated items/totals/payment.
 */
export function editSale(saleId: number, input: CreateSaleInput, actor: Actor) {
  return withTransaction((db) => {
    const existing = db.prepare("SELECT * FROM sales WHERE id = ?").get(saleId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) throw new Error("Sale invoice not found.");
    if (existing.status === "cancelled") {
      throw new Error("Cannot edit a cancelled invoice.");
    }
    if (!input.items || input.items.length === 0) {
      throw new Error("Invoice must contain at least one egg item.");
    }

    const invNo = String(existing.invoice_number);
    const oldItems = db
      .prepare("SELECT * FROM sale_items WHERE sale_id = ?")
      .all(saleId) as Array<{ category_id: number; total_eggs: number; unit_cost_per_egg: number }>;

    const editDate = input.sale_date || String(existing.sale_date);

    // Step 1: Reverse previous stock deductions
    for (const item of oldItems) {
      recordStockMovement(db, {
        categoryId: item.category_id,
        movementDate: editDate,
        movementType: "sale_reversal",
        quantityEggs: item.total_eggs,
        unitCostPerEgg: item.unit_cost_per_egg,
        referenceType: "sale_edit_reversal",
        referenceId: saleId,
        referenceNumber: invNo,
        notes: `Edit reversal for ${invNo}`,
        isDemo: Number(existing.is_demo || 0),
        createdBy: actor.id,
      });
    }

    // Step 2: Reverse previous customer ledger debit + linked upfront payment
    addCustomerLedgerEntry(db, {
      customerId: Number(existing.customer_id),
      entryDate: editDate,
      transactionType: "sale_reversal",
      referenceId: saleId,
      referenceNumber: invNo,
      description: `Edit Reversal of Invoice ${invNo}`,
      debit: 0,
      credit: Number(existing.grand_total),
      isDemo: Number(existing.is_demo || 0),
      createdBy: actor.id,
    });

    const oldPayments = db
      .prepare("SELECT * FROM payments WHERE sale_id = ? AND status = 'active'")
      .all(saleId) as Array<{ id: number; receipt_number: string; amount: number }>;
    for (const p of oldPayments) {
      db.prepare("UPDATE payments SET status = 'cancelled' WHERE id = ?").run(p.id);
      addCustomerLedgerEntry(db, {
        customerId: Number(existing.customer_id),
        entryDate: editDate,
        transactionType: "payment_reversal",
        referenceId: p.id,
        referenceNumber: p.receipt_number,
        description: `Edit Reversal of Payment (${p.receipt_number}) on ${invNo}`,
        debit: p.amount,
        credit: 0,
        isDemo: Number(existing.is_demo || 0),
        createdBy: actor.id,
      });
    }

    // Step 3: Validate new items and stock
    const settings = getSettings(db);
    const allowOverride = Boolean(input.override_stock) && Boolean(settings.allow_negative_stock_override);
    const customer = db
      .prepare("SELECT id, shop_name FROM customers WHERE id = ?")
      .get(input.customer_id) as { id: number; shop_name: string } | undefined;
    if (!customer) throw new Error("Selected customer not found.");

    const eggsByCat = new Map<number, number>();
    let totalEggsAll = 0;
    let subtotal = 0;

    const computedItems = input.items.map((item) => {
      const cat = getCategoryUnitConfig(item.category_id, db);
      const qty = Number(item.quantity);
      if (!Number.isFinite(qty) || qty <= 0) throw new Error(`Invalid quantity for ${cat.name}.`);
      const rate = roundMoney(item.rate_per_unit);
      const perUnit = eggsPerUnit(item.unit, cat);
      const itemEggs = toIndividualEggs(qty, item.unit, cat);
      const lineTotal = mulMoney(rate, qty);

      eggsByCat.set(cat.id, (eggsByCat.get(cat.id) || 0) + itemEggs);
      totalEggsAll += itemEggs;
      subtotal = addMoney(subtotal, lineTotal);

      return {
        category_id: cat.id,
        quantity: qty,
        unit: item.unit,
        eggs_per_unit: perUnit,
        total_eggs: itemEggs,
        rate_per_unit: rate,
        line_total: lineTotal,
        unit_cost_per_egg: cat.avg_cost_per_egg,
      };
    });

    for (const [catId, neededEggs] of eggsByCat.entries()) {
      const cat = getCategoryUnitConfig(catId, db);
      if (neededEggs > cat.current_stock_eggs && !allowOverride) {
        throw new Error(
          `Insufficient stock for ${cat.name}. Available: ${cat.current_stock_eggs} eggs, Requested: ${neededEggs} eggs.`
        );
      }
    }

    const discount = roundMoney(Math.max(0, input.discount || 0));
    const grandTotal = Math.max(0, subMoney(subtotal, discount));
    const previousBalance = getCustomerBalance(customer.id, db);
    const totalPayable = addMoney(previousBalance, grandTotal);
    const amountReceived = roundMoney(Math.max(0, input.amount_received || 0));
    const remainingBalance = subMoney(totalPayable, amountReceived);
    const paymentMethod = input.payment_method || "Cash";
    const paymentStatus: "paid" | "partial" | "unpaid" =
      remainingBalance <= 0 || amountReceived >= grandTotal
        ? "paid"
        : amountReceived > 0
          ? "partial"
          : "unpaid";

    const now = timestampPKT();
    db.prepare(`
      UPDATE sales SET
        sale_date = ?, customer_id = ?, total_eggs = ?, subtotal = ?, discount = ?,
        grand_total = ?, previous_balance = ?, total_payable = ?, amount_received = ?,
        remaining_balance = ?, payment_method = ?, payment_status = ?, notes = ?,
        override_stock = ?, updated_at = ?
      WHERE id = ?
    `).run(
      editDate,
      customer.id,
      totalEggsAll,
      subtotal,
      discount,
      grandTotal,
      previousBalance,
      totalPayable,
      amountReceived,
      remainingBalance,
      paymentMethod,
      paymentStatus,
      input.notes?.trim() || "",
      allowOverride ? 1 : 0,
      now,
      saleId
    );

    db.prepare("DELETE FROM sale_items WHERE sale_id = ?").run(saleId);
    const insertItem = db.prepare(`
      INSERT INTO sale_items (
        sale_id, category_id, quantity, unit, eggs_per_unit,
        total_eggs, rate_per_unit, line_total, unit_cost_per_egg
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const ci of computedItems) {
      insertItem.run(
        saleId,
        ci.category_id,
        ci.quantity,
        ci.unit,
        ci.eggs_per_unit,
        ci.total_eggs,
        ci.rate_per_unit,
        ci.line_total,
        ci.unit_cost_per_egg
      );
      recordStockMovement(db, {
        categoryId: ci.category_id,
        movementDate: editDate,
        movementType: "sale",
        quantityEggs: -ci.total_eggs,
        unitCostPerEgg: ci.unit_cost_per_egg,
        referenceType: "sale",
        referenceId: saleId,
        referenceNumber: invNo,
        notes: `Updated sale ${invNo} to ${customer.shop_name}`,
        isDemo: Number(existing.is_demo || 0),
        createdBy: actor.id,
      });
    }

    addCustomerLedgerEntry(db, {
      customerId: customer.id,
      entryDate: editDate,
      transactionType: "sale",
      referenceId: saleId,
      referenceNumber: invNo,
      description: `Egg Sale (Updated ${invNo})`,
      debit: grandTotal,
      credit: 0,
      isDemo: Number(existing.is_demo || 0),
      createdBy: actor.id,
    });

    if (amountReceived > 0) {
      const receiptNumber = generateNextNumber(db, "payment");
      const payRes = db
        .prepare(
          `INSERT INTO payments (
            receipt_number, party_type, customer_id, sale_id, payment_date,
            amount, payment_method, reference_number, notes, status, is_demo, created_by, created_at
          ) VALUES (?, 'customer', ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
        )
        .run(
          receiptNumber,
          customer.id,
          saleId,
          editDate,
          amountReceived,
          paymentMethod,
          invNo,
          `Payment on updated invoice ${invNo}`,
          Number(existing.is_demo || 0),
          actor.id,
          now
        );
      addCustomerLedgerEntry(db, {
        customerId: customer.id,
        entryDate: editDate,
        transactionType: "payment",
        referenceId: Number(payRes.lastInsertRowid),
        referenceNumber: receiptNumber,
        description: `Payment Received (Updated ${invNo}) via ${paymentMethod}`,
        debit: 0,
        credit: amountReceived,
        isDemo: Number(existing.is_demo || 0),
        createdBy: actor.id,
      });
    }

    writeAuditLog({
      userId: actor.id,
      username: actor.username,
      action: "EDIT_SALE",
      entityType: "sale",
      entityId: saleId,
      details: { invoice_number: invNo, grand_total: grandTotal, amount_received: amountReceived },
    });

    return {
      id: saleId,
      invoice_number: invNo,
      grand_total: grandTotal,
      remaining_balance: getCustomerBalance(customer.id, db),
    };
  });
}

/* ============================================================================
   PAYMENTS (CUSTOMER RECOVERY & SUPPLIER PAYMENTS)
   ============================================================================ */

export function recordPayment(
  input: {
    party_type: "customer" | "supplier";
    customer_id?: number | null;
    supplier_id?: number | null;
    payment_date?: string;
    amount: number;
    payment_method: string;
    reference_number?: string;
    notes?: string;
    is_demo?: number;
  },
  actor: Actor
) {
  return withTransaction((db) => {
    const amount = roundMoney(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error("Payment amount must be greater than zero.");
    }
    const paymentDate = input.payment_date || todayPKT();
    const receiptNumber = generateNextNumber(db, "payment");
    const now = timestampPKT();

    if (input.party_type === "customer") {
      if (!input.customer_id) throw new Error("Select a shop/customer.");
      const cust = db
        .prepare("SELECT id, shop_name FROM customers WHERE id = ?")
        .get(input.customer_id) as { id: number; shop_name: string } | undefined;
      if (!cust) throw new Error("Selected customer not found.");

      const res = db
        .prepare(
          `INSERT INTO payments (
            receipt_number, party_type, customer_id, payment_date, amount,
            payment_method, reference_number, notes, status, is_demo, created_by, created_at
          ) VALUES (?, 'customer', ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
        )
        .run(
          receiptNumber,
          cust.id,
          paymentDate,
          amount,
          input.payment_method || "Cash",
          input.reference_number?.trim() || "",
          input.notes?.trim() || "",
          input.is_demo ?? 0,
          actor.id,
          now
        );
      const paymentId = Number(res.lastInsertRowid);

      const newBalance = addCustomerLedgerEntry(db, {
        customerId: cust.id,
        entryDate: paymentDate,
        transactionType: "payment",
        referenceId: paymentId,
        referenceNumber: receiptNumber,
        description: `Payment Received (${receiptNumber}) via ${input.payment_method}${input.reference_number ? ` [Ref: ${input.reference_number}]` : ""}`,
        debit: 0,
        credit: amount,
        isDemo: input.is_demo ?? 0,
        createdBy: actor.id,
      });

      writeAuditLog({
        userId: actor.id,
        username: actor.username,
        action: "RECORD_CUSTOMER_PAYMENT",
        entityType: "payment",
        entityId: paymentId,
        details: { receipt_number: receiptNumber, customer_id: cust.id, amount, new_balance: newBalance },
      });

      return { id: paymentId, receipt_number: receiptNumber, new_balance: newBalance };
    } else {
      if (!input.supplier_id) throw new Error("Select a supplier.");
      const sup = db
        .prepare("SELECT id, name FROM suppliers WHERE id = ?")
        .get(input.supplier_id) as { id: number; name: string } | undefined;
      if (!sup) throw new Error("Selected supplier not found.");

      const res = db
        .prepare(
          `INSERT INTO payments (
            receipt_number, party_type, supplier_id, payment_date, amount,
            payment_method, reference_number, notes, status, is_demo, created_by, created_at
          ) VALUES (?, 'supplier', ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
        )
        .run(
          receiptNumber,
          sup.id,
          paymentDate,
          amount,
          input.payment_method || "Cash",
          input.reference_number?.trim() || "",
          input.notes?.trim() || "",
          input.is_demo ?? 0,
          actor.id,
          now
        );
      const paymentId = Number(res.lastInsertRowid);

      const newBalance = addSupplierLedgerEntry(db, {
        supplierId: sup.id,
        entryDate: paymentDate,
        transactionType: "payment",
        referenceId: paymentId,
        referenceNumber: receiptNumber,
        description: `Payment to Supplier (${receiptNumber}) via ${input.payment_method}${input.reference_number ? ` [Ref: ${input.reference_number}]` : ""}`,
        debit: amount,
        credit: 0,
        isDemo: input.is_demo ?? 0,
        createdBy: actor.id,
      });

      writeAuditLog({
        userId: actor.id,
        username: actor.username,
        action: "RECORD_SUPPLIER_PAYMENT",
        entityType: "payment",
        entityId: paymentId,
        details: { receipt_number: receiptNumber, supplier_id: sup.id, amount, new_balance: newBalance },
      });

      return { id: paymentId, receipt_number: receiptNumber, new_balance: newBalance };
    }
  });
}

export function cancelPayment(paymentId: number, reason: string, actor: Actor) {
  return withTransaction((db) => {
    const pay = db.prepare("SELECT * FROM payments WHERE id = ?").get(paymentId) as
      | Record<string, unknown>
      | undefined;
    if (!pay) throw new Error("Payment record not found.");
    if (pay.status === "cancelled") throw new Error("Payment is already cancelled.");

    const today = todayPKT();
    const receiptNo = String(pay.receipt_number);
    const amount = Number(pay.amount);

    db.prepare("UPDATE payments SET status = 'cancelled', notes = ? WHERE id = ?").run(
      `${pay.notes ? `${pay.notes} | ` : ""}Cancelled: ${reason}`,
      paymentId
    );

    if (pay.party_type === "customer" && pay.customer_id) {
      addCustomerLedgerEntry(db, {
        customerId: Number(pay.customer_id),
        entryDate: today,
        transactionType: "payment_reversal",
        referenceId: paymentId,
        referenceNumber: receiptNo,
        description: `Reversal of Cancelled Payment (${receiptNo})`,
        debit: amount,
        credit: 0,
        isDemo: Number(pay.is_demo || 0),
        createdBy: actor.id,
      });
    } else if (pay.party_type === "supplier" && pay.supplier_id) {
      addSupplierLedgerEntry(db, {
        supplierId: Number(pay.supplier_id),
        entryDate: today,
        transactionType: "payment_reversal",
        referenceId: paymentId,
        referenceNumber: receiptNo,
        description: `Reversal of Cancelled Supplier Payment (${receiptNo})`,
        credit: amount,
        debit: 0,
        isDemo: Number(pay.is_demo || 0),
        createdBy: actor.id,
      });
    }

    writeAuditLog({
      userId: actor.id,
      username: actor.username,
      action: "CANCEL_PAYMENT",
      entityType: "payment",
      entityId: paymentId,
      details: { receipt_number: receiptNo, amount, reason },
    });

    return { ok: true };
  });
}

/* ============================================================================
   STOCK ADJUSTMENTS (OPENING STOCK, MANUAL ADD/SUBTRACT, DAMAGED)
   ============================================================================ */

export function createStockAdjustment(
  input: {
    category_id: number;
    adjustment_date?: string;
    adjustment_type: "opening" | "add" | "subtract" | "damage";
    cartons?: number;
    trays?: number;
    dozens?: number;
    pieces?: number;
    cost_per_tray?: number;
    reason: string;
    notes?: string;
    is_demo?: number;
  },
  actor: Actor
) {
  return withTransaction((db) => {
    const cat = getCategoryUnitConfig(input.category_id, db);
    const cartons = Math.max(0, Math.floor(input.cartons || 0));
    const trays = Math.max(0, Math.floor(input.trays || 0));
    const dozens = Math.max(0, Math.floor(input.dozens || 0));
    const pieces = Math.max(0, Math.floor(input.pieces || 0));
    const absEggs = combineToEggs({ cartons, trays, dozens, pieces }, cat);

    if (absEggs <= 0) {
      throw new Error("Adjustment quantity must be at least 1 egg.");
    }

    const isOut = input.adjustment_type === "subtract" || input.adjustment_type === "damage";
    if (isOut && absEggs > cat.current_stock_eggs) {
      throw new Error(
        `Cannot deduct ${absEggs} eggs from ${cat.name}. Only ${cat.current_stock_eggs} eggs currently in stock.`
      );
    }

    const signedEggs = isOut ? -absEggs : absEggs;
    const adjDate = input.adjustment_date || todayPKT();
    const unitCost =
      input.cost_per_tray && input.cost_per_tray > 0
        ? roundRate(input.cost_per_tray / cat.trayEggs)
        : cat.avg_cost_per_egg > 0
          ? cat.avg_cost_per_egg
          : roundRate(cat.default_purchase_rate_tray / cat.trayEggs);
    const totalCost = roundMoney(absEggs * unitCost);

    const res = db
      .prepare(
        `INSERT INTO stock_adjustments (
          category_id, adjustment_date, adjustment_type, cartons, trays, dozens, pieces,
          quantity_eggs, unit_cost_per_egg, total_cost, reason, notes, is_demo, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        cat.id,
        adjDate,
        input.adjustment_type,
        cartons,
        trays,
        dozens,
        pieces,
        signedEggs,
        unitCost,
        totalCost,
        input.reason.trim(),
        input.notes?.trim() || "",
        input.is_demo ?? 0,
        actor.id,
        timestampPKT()
      );
    const adjId = Number(res.lastInsertRowid);

    const movementType =
      input.adjustment_type === "opening"
        ? "opening"
        : input.adjustment_type === "damage"
          ? "damage"
          : input.adjustment_type === "add"
            ? "adjustment_in"
            : "adjustment_out";

    const mv = recordStockMovement(db, {
      categoryId: cat.id,
      movementDate: adjDate,
      movementType,
      quantityEggs: signedEggs,
      unitCostPerEgg: unitCost,
      updateAvgCost: input.adjustment_type === "opening" || input.adjustment_type === "add",
      referenceType: "stock_adjustment",
      referenceId: adjId,
      referenceNumber: `ADJ-${adjId}`,
      notes: `${input.reason}${input.notes ? ` - ${input.notes}` : ""}`,
      isDemo: input.is_demo ?? 0,
      createdBy: actor.id,
    });

    writeAuditLog({
      userId: actor.id,
      username: actor.username,
      action: "STOCK_ADJUSTMENT",
      entityType: "stock_adjustment",
      entityId: adjId,
      details: { category_id: cat.id, type: input.adjustment_type, eggs: signedEggs, new_stock: mv.newStockEggs },
    });

    return { id: adjId, new_stock_eggs: mv.newStockEggs, total_cost: totalCost };
  });
}

/* ============================================================================
   RETURNS & DAMAGED EGGS
   ============================================================================ */

export function createReturnOrDamage(
  input: {
    return_type: "customer_return" | "supplier_return" | "damaged" | "expired";
    return_date?: string;
    customer_id?: number | null;
    supplier_id?: number | null;
    original_sale_id?: number | null;
    original_purchase_id?: number | null;
    category_id: number;
    quantity: number;
    unit: EggUnit;
    is_saleable?: boolean;
    refund_amount?: number;
    reason: string;
    notes?: string;
    is_demo?: number;
  },
  actor: Actor
) {
  return withTransaction((db) => {
    const cat = getCategoryUnitConfig(input.category_id, db);
    const qty = Number(input.quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new Error("Quantity must be greater than zero.");
    }
    const totalEggs = toIndividualEggs(qty, input.unit, cat);
    if (totalEggs <= 0) throw new Error("Total eggs must be at least 1.");

    const returnDate = input.return_date || todayPKT();
    const returnNumber = generateNextNumber(db, "return");
    const unitCost = cat.avg_cost_per_egg > 0 ? cat.avg_cost_per_egg : roundRate(cat.default_purchase_rate_tray / cat.trayEggs);
    const totalCost = roundMoney(totalEggs * unitCost);
    const refundAmount = roundMoney(Math.max(0, input.refund_amount || 0));
    const isSaleable = input.return_type === "customer_return" ? (input.is_saleable ? 1 : 0) : 0;

    if (input.return_type === "customer_return" && !input.customer_id) {
      throw new Error("Select a customer/shop for customer returns.");
    }
    if (input.return_type === "supplier_return" && !input.supplier_id) {
      throw new Error("Select a supplier for supplier returns.");
    }
    if (
      (input.return_type === "damaged" ||
        input.return_type === "expired" ||
        input.return_type === "supplier_return") &&
      totalEggs > cat.current_stock_eggs
    ) {
      throw new Error(
        `Insufficient stock for ${cat.name}. Available: ${cat.current_stock_eggs} eggs, Entered: ${totalEggs} eggs.`
      );
    }

    const res = db
      .prepare(
        `INSERT INTO returns (
          return_number, return_type, return_date, customer_id, supplier_id,
          original_sale_id, original_purchase_id, category_id, quantity, unit,
          total_eggs, is_saleable, refund_amount, unit_cost_per_egg, total_cost,
          reason, notes, status, is_demo, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
      )
      .run(
        returnNumber,
        input.return_type,
        returnDate,
        input.customer_id ?? null,
        input.supplier_id ?? null,
        input.original_sale_id ?? null,
        input.original_purchase_id ?? null,
        cat.id,
        qty,
        input.unit,
        totalEggs,
        isSaleable,
        refundAmount,
        unitCost,
        totalCost,
        input.reason.trim(),
        input.notes?.trim() || "",
        input.is_demo ?? 0,
        actor.id,
        timestampPKT()
      );
    const returnId = Number(res.lastInsertRowid);

    if (input.return_type === "customer_return") {
      // Only increase stock if returned eggs are saleable
      if (isSaleable === 1) {
        recordStockMovement(db, {
          categoryId: cat.id,
          movementDate: returnDate,
          movementType: "return_customer_saleable",
          quantityEggs: totalEggs,
          unitCostPerEgg: unitCost,
          referenceType: "return",
          referenceId: returnId,
          referenceNumber: returnNumber,
          notes: `Saleable customer return (${returnNumber}): ${input.reason}`,
          isDemo: input.is_demo ?? 0,
          createdBy: actor.id,
        });
      }
      if (refundAmount > 0 && input.customer_id) {
        addCustomerLedgerEntry(db, {
          customerId: input.customer_id,
          entryDate: returnDate,
          transactionType: "return",
          referenceId: returnId,
          referenceNumber: returnNumber,
          description: `Sales Return Credit (${returnNumber}) - ${cat.name}`,
          debit: 0,
          credit: refundAmount,
          isDemo: input.is_demo ?? 0,
          createdBy: actor.id,
        });
      }
    } else if (input.return_type === "supplier_return") {
      recordStockMovement(db, {
        categoryId: cat.id,
        movementDate: returnDate,
        movementType: "return_supplier",
        quantityEggs: -totalEggs,
        unitCostPerEgg: unitCost,
        referenceType: "return",
        referenceId: returnId,
        referenceNumber: returnNumber,
        notes: `Returned to supplier (${returnNumber}): ${input.reason}`,
        isDemo: input.is_demo ?? 0,
        createdBy: actor.id,
      });
      if (refundAmount > 0 && input.supplier_id) {
        addSupplierLedgerEntry(db, {
          supplierId: input.supplier_id,
          entryDate: returnDate,
          transactionType: "return",
          referenceId: returnId,
          referenceNumber: returnNumber,
          description: `Supplier Return Debit (${returnNumber}) - ${cat.name}`,
          debit: refundAmount,
          credit: 0,
          isDemo: input.is_demo ?? 0,
          createdBy: actor.id,
        });
      }
    } else {
      // damaged or expired: reduce available stock
      recordStockMovement(db, {
        categoryId: cat.id,
        movementDate: returnDate,
        movementType: "damage",
        quantityEggs: -totalEggs,
        unitCostPerEgg: unitCost,
        referenceType: "return",
        referenceId: returnId,
        referenceNumber: returnNumber,
        notes: `${input.return_type === "expired" ? "Expired" : "Damaged/Broken"} eggs (${returnNumber}): ${input.reason}`,
        isDemo: input.is_demo ?? 0,
        createdBy: actor.id,
      });
    }

    writeAuditLog({
      userId: actor.id,
      username: actor.username,
      action: "CREATE_RETURN_OR_DAMAGE",
      entityType: "return",
      entityId: returnId,
      details: {
        return_number: returnNumber,
        return_type: input.return_type,
        total_eggs: totalEggs,
        is_saleable: isSaleable,
        refund_amount: refundAmount,
        total_cost: totalCost,
      },
    });

    return { id: returnId, return_number: returnNumber, total_eggs: totalEggs, total_cost: totalCost };
  });
}

/* ============================================================================
   DEMO DATA SEEDING & CLEAN REMOVAL
   ============================================================================ */

export function hasDemoData(): boolean {
  const db = getDb();
  const s = (db.prepare("SELECT COUNT(*) as c FROM suppliers WHERE is_demo = 1").get() as { c: number }).c;
  const c = (db.prepare("SELECT COUNT(*) as c FROM customers WHERE is_demo = 1").get() as { c: number }).c;
  return s > 0 || c > 0;
}

export function clearDemoData(actor: Actor): { ok: boolean; message: string } {
  return withTransaction((db) => {
    // Delete demo transactional data in FK-safe order
    db.prepare("DELETE FROM payments WHERE is_demo = 1").run();
    db.prepare("DELETE FROM customer_ledger WHERE is_demo = 1").run();
    db.prepare("DELETE FROM supplier_ledger WHERE is_demo = 1").run();
    db.prepare("DELETE FROM sale_items WHERE sale_id IN (SELECT id FROM sales WHERE is_demo = 1)").run();
    db.prepare("DELETE FROM sales WHERE is_demo = 1").run();
    db.prepare("DELETE FROM purchase_items WHERE purchase_id IN (SELECT id FROM purchases WHERE is_demo = 1)").run();
    db.prepare("DELETE FROM purchases WHERE is_demo = 1").run();
    db.prepare("DELETE FROM returns WHERE is_demo = 1").run();
    db.prepare("DELETE FROM stock_adjustments WHERE is_demo = 1").run();
    db.prepare("DELETE FROM stock_movements WHERE is_demo = 1").run();
    db.prepare("DELETE FROM expenses WHERE is_demo = 1").run();
    db.prepare("DELETE FROM customers WHERE is_demo = 1").run();
    db.prepare("DELETE FROM suppliers WHERE is_demo = 1").run();

    // Recompute exact stock per category from remaining non-demo stock_movements
    const cats = db.prepare("SELECT id, default_purchase_rate_tray, tray_eggs FROM egg_categories").all() as Array<{
      id: number;
      default_purchase_rate_tray: number;
      tray_eggs: number;
    }>;
    for (const cat of cats) {
      const sumRow = db
        .prepare("SELECT COALESCE(SUM(quantity_eggs), 0) AS total FROM stock_movements WHERE category_id = ?")
        .get(cat.id) as { total: number };
      const lastCostRow = db
        .prepare(
          `SELECT unit_cost_per_egg FROM stock_movements
           WHERE category_id = ? AND quantity_eggs > 0 AND unit_cost_per_egg > 0
           ORDER BY id DESC LIMIT 1`
        )
        .get(cat.id) as { unit_cost_per_egg: number } | undefined;
      const avgCost = lastCostRow
        ? lastCostRow.unit_cost_per_egg
        : roundRate(cat.default_purchase_rate_tray / Math.max(1, cat.tray_eggs));

      db.prepare("UPDATE egg_categories SET current_stock_eggs = ?, avg_cost_per_egg = ?, updated_at = ? WHERE id = ?").run(
        sumRow.total || 0,
        avgCost,
        timestampPKT(),
        cat.id
      );
    }

    // Recompute running balances for remaining real customers & suppliers
    const remCustomers = db.prepare("SELECT id FROM customers").all() as Array<{ id: number }>;
    for (const c of remCustomers) recalculateCustomerLedger(c.id, db);
    const remSuppliers = db.prepare("SELECT id FROM suppliers").all() as Array<{ id: number }>;
    for (const s of remSuppliers) recalculateSupplierLedger(s.id, db);

    writeAuditLog({
      userId: actor.id,
      username: actor.username,
      action: "CLEAR_DEMO_DATA",
      entityType: "system",
      details: { message: "Removed all sample demo records" },
    });

    return { ok: true, message: "All sample demo data has been cleanly removed." };
  });
}

export function seedDemoData(actor: Actor): { ok: boolean; message: string } {
  if (hasDemoData()) {
    return { ok: true, message: "Sample demo data is already loaded." };
  }

  return withTransaction((db) => {
    const today = todayPKT();
    const cats = db.prepare("SELECT id, name FROM egg_categories ORDER BY sort_order ASC").all() as Array<{
      id: number;
      name: string;
    }>;
    const catByName = (name: string) => cats.find((c) => c.name === name)?.id || cats[0].id;
    const smallId = catByName("Small Eggs");
    const medId = catByName("Medium Eggs");
    const largeId = catByName("Large Eggs");
    const jumboId = catByName("Jumbo Eggs");
    const desiId = catByName("Desi Eggs");

    // 1. Suppliers
    const sup1 = createSupplier(
      {
        name: "Haji Muhammad Akram",
        business_name: "Punjab Poultry Farms",
        phone: "0300-4455667",
        address: "Raiwind Road Farm #14",
        city: "Lahore",
        opening_balance: 15000,
        notes: "Primary farm supplier for Large & Medium eggs",
        is_demo: 1,
      },
      actor
    );
    const sup2 = createSupplier(
      {
        name: "Chaudhry Tariq Mahmood",
        business_name: "Sadiqabad Organic Poultry",
        phone: "0321-7788990",
        address: "Multan Road Egg Mandi",
        city: "Lahore",
        opening_balance: 0,
        notes: "Desi & Jumbo eggs wholesale farm",
        is_demo: 1,
      },
      actor
    );

    // 2. Purchases
    createPurchase(
      {
        purchase_date: today,
        supplier_id: sup1,
        items: [
          { category_id: largeId, cartons: 12, rate_unit: "tray", purchase_rate: 690 },
          { category_id: medId, cartons: 8, rate_unit: "tray", purchase_rate: 640 },
          { category_id: smallId, cartons: 5, rate_unit: "tray", purchase_rate: 590 },
        ],
        discount: 1000,
        additional_expenses: 2500,
        amount_paid: 120000,
        payment_method: "Bank Transfer",
        notes: "Morning farm delivery - Van #LEA-4421",
        is_demo: 1,
      },
      actor
    );

    createPurchase(
      {
        purchase_date: today,
        supplier_id: sup2,
        items: [
          { category_id: jumboId, cartons: 4, rate_unit: "tray", purchase_rate: 750 },
          { category_id: desiId, cartons: 3, rate_unit: "tray", purchase_rate: 1050 },
        ],
        discount: 0,
        additional_expenses: 800,
        amount_paid: 50000,
        payment_method: "Cash",
        notes: "Fresh Desi & Jumbo lot",
        is_demo: 1,
      },
      actor
    );

    // 3. Retail Shops / Customers
    const shop1 = createCustomer(
      {
        shop_name: "Al Madina General Store",
        owner_name: "Muhammad Bilal",
        phone: "0301-8899112",
        address: "Shop #12, Main Bazaar",
        area: "Johar Town",
        city: "Lahore",
        opening_balance: 2000,
        credit_limit: 50000,
        notes: "Regular daily buyer",
        is_demo: 1,
      },
      actor
    );
    const shop2 = createCustomer(
      {
        shop_name: "Bismillah Bakery & Mart",
        owner_name: "Hafiz Usman",
        phone: "0333-4567891",
        address: "Block C Market",
        area: "Model Town",
        city: "Lahore",
        opening_balance: 8500,
        credit_limit: 75000,
        notes: "High volume bakery - prefers Large & Jumbo",
        is_demo: 1,
      },
      actor
    );
    const shop3 = createCustomer(
      {
        shop_name: "Madni Super Store",
        owner_name: "Salman Ahmed",
        phone: "0322-9900112",
        address: "Link Road Commercial",
        area: "Gulberg",
        city: "Lahore",
        opening_balance: 0,
        credit_limit: 40000,
        notes: "Pays via Easypaisa/Cash",
        is_demo: 1,
      },
      actor
    );
    const shop4 = createCustomer(
      {
        shop_name: "Lahore Fresh Mart",
        owner_name: "Kamran Siddiqui",
        phone: "0345-1122334",
        address: "Phase 3 Y-Block",
        area: "DHA",
        city: "Lahore",
        opening_balance: 4500,
        credit_limit: 60000,
        notes: "Buys Desi eggs regularly",
        is_demo: 1,
      },
      actor
    );

    // 4. Sales
    createSale(
      {
        sale_date: today,
        customer_id: shop1,
        items: [
          { category_id: largeId, quantity: 10, unit: "tray", rate_per_unit: 750 },
          { category_id: medId, quantity: 5, unit: "tray", rate_per_unit: 700 },
          { category_id: smallId, quantity: 2, unit: "tray", rate_per_unit: 650 },
        ],
        discount: 300,
        amount_received: 5000,
        payment_method: "Cash",
        notes: "Morning supply",
        is_demo: 1,
      },
      actor
    );

    createSale(
      {
        sale_date: today,
        customer_id: shop2,
        items: [
          { category_id: largeId, quantity: 3, unit: "carton", rate_per_unit: 8900 },
          { category_id: jumboId, quantity: 8, unit: "tray", rate_per_unit: 820 },
        ],
        discount: 260,
        amount_received: 25000,
        payment_method: "Bank Transfer",
        notes: "Bakery bulk order",
        is_demo: 1,
      },
      actor
    );

    createSale(
      {
        sale_date: today,
        customer_id: shop3,
        items: [
          { category_id: medId, quantity: 12, unit: "tray", rate_per_unit: 700 },
          { category_id: smallId, quantity: 6, unit: "tray", rate_per_unit: 650 },
        ],
        discount: 0,
        amount_received: 12300,
        payment_method: "Easypaisa",
        notes: "Full cash/Easypaisa settlement",
        is_demo: 1,
      },
      actor
    );

    createSale(
      {
        sale_date: today,
        customer_id: shop4,
        items: [
          { category_id: desiId, quantity: 10, unit: "tray", rate_per_unit: 1200 },
          { category_id: largeId, quantity: 6, unit: "tray", rate_per_unit: 750 },
        ],
        discount: 500,
        amount_received: 10000,
        payment_method: "JazzCash",
        notes: "DHA morning delivery",
        is_demo: 1,
      },
      actor
    );

    // 5. Recovery Payment
    recordPayment(
      {
        party_type: "customer",
        customer_id: shop2,
        payment_date: today,
        amount: 6000,
        payment_method: "Cash",
        reference_number: "REC-MORNING",
        notes: "Previous balance recovery",
        is_demo: 1,
      },
      actor
    );

    // 6. Damaged eggs record
    createReturnOrDamage(
      {
        return_type: "damaged",
        return_date: today,
        category_id: largeId,
        quantity: 18,
        unit: "piece",
        reason: "Broken during unloading at godown",
        is_demo: 1,
      },
      actor
    );

    // 7. Expenses
    const now = timestampPKT();
    db.prepare(
      `INSERT INTO expenses (expense_date, category, description, amount, payment_method, notes, status, is_demo, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', 1, ?, ?)`
    ).run(today, "Fuel", "Delivery Suzuki Pickup Petrol", 2200, "Cash", "Morning route", actor.id, now);
    db.prepare(
      `INSERT INTO expenses (expense_date, category, description, amount, payment_method, notes, status, is_demo, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', 1, ?, ?)`
    ).run(today, "Loading / Unloading", "Farm truck unloading labour", 1500, "Cash", "2 helpers", actor.id, now);

    writeAuditLog({
      userId: actor.id,
      username: actor.username,
      action: "SEED_DEMO_DATA",
      entityType: "system",
      details: { message: "Loaded realistic Pakistani egg distribution demo dataset" },
    });

    return { ok: true, message: "Realistic sample business data loaded successfully." };
  });
}
