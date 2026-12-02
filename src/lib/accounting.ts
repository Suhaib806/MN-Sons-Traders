import { getDb, withTransaction, type DbClient } from "./db";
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

export async function getSettings(db?: DbClient): Promise<BusinessSettingsRow> {
  const conn = db ?? (await getDb());
  return (await conn.get<BusinessSettingsRow>("SELECT * FROM business_settings WHERE id = 1"))!;
}

export async function getCategoryUnitConfig(
  categoryId: number,
  db?: DbClient
): Promise<
  UnitConfig & {
    id: number;
    name: string;
    current_stock_eggs: number;
    avg_cost_per_egg: number;
    default_selling_rate_tray: number;
    default_purchase_rate_tray: number;
    low_stock_threshold_eggs: number;
  }
> {
  const conn = db ?? (await getDb());
  const row = await conn.get<{
    id: number;
    name: string;
    tray_eggs: number;
    carton_trays: number;
    current_stock_eggs: number;
    avg_cost_per_egg: number;
    default_selling_rate_tray: number;
    default_purchase_rate_tray: number;
    low_stock_threshold_eggs: number;
  }>(
    `SELECT id, name, tray_eggs, carton_trays, current_stock_eggs, avg_cost_per_egg,
            default_selling_rate_tray, default_purchase_rate_tray, low_stock_threshold_eggs
     FROM egg_categories WHERE id = ?`,
    [categoryId]
  );
  if (!row) {
    throw new Error(`Egg category #${categoryId} not found.`);
  }
  return {
    id: Number(row.id),
    name: row.name,
    trayEggs: Number(row.tray_eggs),
    cartonTrays: Number(row.carton_trays),
    current_stock_eggs: Number(row.current_stock_eggs),
    avg_cost_per_egg: Number(row.avg_cost_per_egg),
    default_selling_rate_tray: Number(row.default_selling_rate_tray),
    default_purchase_rate_tray: Number(row.default_purchase_rate_tray),
    low_stock_threshold_eggs: Number(row.low_stock_threshold_eggs),
  };
}

/** Generate unique sequential document number inside a transaction */
export async function generateNextNumber(
  db: DbClient,
  type: "invoice" | "purchase" | "payment" | "return"
): Promise<string> {
  const settings = await getSettings(db);
  if (type === "invoice") {
    let num = Number(settings.next_invoice_number);
    let candidate = `${settings.invoice_prefix}-${num}`;
    while (await db.get("SELECT 1 AS ok FROM sales WHERE invoice_number = ?", [candidate])) {
      num++;
      candidate = `${settings.invoice_prefix}-${num}`;
    }
    await db.run("UPDATE business_settings SET next_invoice_number = ?, updated_at = ? WHERE id = 1", [
      num + 1,
      timestampPKT(),
    ]);
    return candidate;
  }
  if (type === "purchase") {
    let num = Number(settings.next_purchase_number);
    let candidate = `${settings.purchase_prefix}-${num}`;
    while (await db.get("SELECT 1 AS ok FROM purchases WHERE invoice_number = ?", [candidate])) {
      num++;
      candidate = `${settings.purchase_prefix}-${num}`;
    }
    await db.run("UPDATE business_settings SET next_purchase_number = ?, updated_at = ? WHERE id = 1", [
      num + 1,
      timestampPKT(),
    ]);
    return candidate;
  }
  if (type === "payment") {
    let num = Number(settings.next_payment_number);
    let candidate = `PAY-${num}`;
    while (await db.get("SELECT 1 AS ok FROM payments WHERE receipt_number = ?", [candidate])) {
      num++;
      candidate = `PAY-${num}`;
    }
    await db.run("UPDATE business_settings SET next_payment_number = ?, updated_at = ? WHERE id = 1", [
      num + 1,
      timestampPKT(),
    ]);
    return candidate;
  }
  let num = Number(settings.next_return_number);
  let candidate = `RET-${num}`;
  while (await db.get("SELECT 1 AS ok FROM returns WHERE return_number = ?", [candidate])) {
    num++;
    candidate = `RET-${num}`;
  }
  await db.run("UPDATE business_settings SET next_return_number = ?, updated_at = ? WHERE id = 1", [
    num + 1,
    timestampPKT(),
  ]);
  return candidate;
}

/** Calculate exact customer balance directly from customer_ledger */
export async function getCustomerBalance(customerId: number, db?: DbClient): Promise<number> {
  const conn = db ?? (await getDb());
  const row = await conn.get<{ total_debit: number; total_credit: number }>(
    `SELECT COALESCE(SUM(debit), 0) AS total_debit, COALESCE(SUM(credit), 0) AS total_credit
     FROM customer_ledger WHERE customer_id = ?`,
    [customerId]
  );
  return subMoney(Number(row?.total_debit || 0), Number(row?.total_credit || 0));
}

/** Calculate exact supplier payable balance directly from supplier_ledger */
export async function getSupplierBalance(supplierId: number, db?: DbClient): Promise<number> {
  const conn = db ?? (await getDb());
  const row = await conn.get<{ total_credit: number; total_debit: number }>(
    `SELECT COALESCE(SUM(credit), 0) AS total_credit, COALESCE(SUM(debit), 0) AS total_debit
     FROM supplier_ledger WHERE supplier_id = ?`,
    [supplierId]
  );
  return subMoney(Number(row?.total_credit || 0), Number(row?.total_debit || 0));
}

/** Recompute chronological running_balance on customer_ledger */
export async function recalculateCustomerLedger(customerId: number, db?: DbClient): Promise<number> {
  const conn = db ?? (await getDb());
  const rows = await conn.query<{ id: number; debit: number; credit: number }>(
    `SELECT id, debit, credit FROM customer_ledger
     WHERE customer_id = ?
     ORDER BY entry_date ASC, id ASC`,
    [customerId]
  );

  let running = 0;
  for (const r of rows) {
    running = subMoney(addMoney(running, Number(r.debit)), Number(r.credit));
    await conn.run("UPDATE customer_ledger SET running_balance = ? WHERE id = ?", [running, r.id]);
  }
  return running;
}

/** Recompute chronological running_balance on supplier_ledger */
export async function recalculateSupplierLedger(supplierId: number, db?: DbClient): Promise<number> {
  const conn = db ?? (await getDb());
  const rows = await conn.query<{ id: number; debit: number; credit: number }>(
    `SELECT id, debit, credit FROM supplier_ledger
     WHERE supplier_id = ?
     ORDER BY entry_date ASC, id ASC`,
    [supplierId]
  );

  let running = 0;
  for (const r of rows) {
    running = subMoney(addMoney(running, Number(r.credit)), Number(r.debit));
    await conn.run("UPDATE supplier_ledger SET running_balance = ? WHERE id = ?", [running, r.id]);
  }
  return running;
}

/** Append entry to customer_ledger and recalculate running balances */
export async function addCustomerLedgerEntry(
  db: DbClient,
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
): Promise<number> {
  const debit = roundMoney(params.debit || 0);
  const credit = roundMoney(params.credit || 0);
  await db.run(
    `INSERT INTO customer_ledger (
      customer_id, entry_date, transaction_type, reference_id, reference_number,
      description, debit, credit, running_balance, is_demo, created_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    [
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
      timestampPKT(),
    ]
  );
  return recalculateCustomerLedger(params.customerId, db);
}

/** Append entry to supplier_ledger and recalculate running balances */
export async function addSupplierLedgerEntry(
  db: DbClient,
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
): Promise<number> {
  const debit = roundMoney(params.debit || 0);
  const credit = roundMoney(params.credit || 0);
  await db.run(
    `INSERT INTO supplier_ledger (
      supplier_id, entry_date, transaction_type, reference_id, reference_number,
      description, debit, credit, running_balance, is_demo, created_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    [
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
      timestampPKT(),
    ]
  );
  return recalculateSupplierLedger(params.supplierId, db);
}

/**
 * Atomic stock movement writer + weighted average cost updater.
 */
export async function recordStockMovement(
  db: DbClient,
  params: {
    categoryId: number;
    movementDate: string;
    movementType: string;
    quantityEggs: number;
    unitCostPerEgg?: number;
    updateAvgCost?: boolean;
    referenceType?: string;
    referenceId?: number | null;
    referenceNumber?: string;
    notes?: string;
    isDemo?: number;
    createdBy?: number | null;
  }
): Promise<{ newStockEggs: number; avgCostPerEgg: number }> {
  const cat = await getCategoryUnitConfig(params.categoryId, db);
  const oldStock = cat.current_stock_eggs;
  const newStock = oldStock + Math.round(params.quantityEggs);

  let newAvgCost = cat.avg_cost_per_egg;
  const incomingCost = params.unitCostPerEgg ?? cat.avg_cost_per_egg;

  if (params.updateAvgCost && params.quantityEggs > 0 && incomingCost > 0) {
    if (oldStock <= 0) {
      newAvgCost = roundRate(incomingCost);
    } else {
      const oldVal = oldStock * cat.avg_cost_per_egg;
      const inVal = params.quantityEggs * incomingCost;
      newAvgCost = roundRate((oldVal + inVal) / (oldStock + params.quantityEggs));
    }
  }

  await db.run(
    `UPDATE egg_categories
     SET current_stock_eggs = ?, avg_cost_per_egg = ?, updated_at = ?
     WHERE id = ?`,
    [newStock, newAvgCost, timestampPKT(), params.categoryId]
  );

  await db.run(
    `INSERT INTO stock_movements (
      category_id, movement_date, movement_type, quantity_eggs, balance_after_eggs,
      unit_cost_per_egg, reference_type, reference_id, reference_number,
      notes, is_demo, created_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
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
      timestampPKT(),
    ]
  );

  return { newStockEggs: newStock, avgCostPerEgg: newAvgCost };
}

/* ============================================================================
   SUPPLIERS & CUSTOMERS CREATION (WITH OPENING BALANCE LEDGER ENTRY)
   ============================================================================ */

export async function createSupplier(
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
): Promise<number> {
  return withTransaction(async (db) => {
    const now = timestampPKT();
    const opening = roundMoney(data.opening_balance || 0);
    const supplierId = await db.insert(
      `INSERT INTO suppliers (
        name, business_name, phone, address, city, opening_balance, notes, is_active, is_demo, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      [
        data.name.trim(),
        data.business_name?.trim() || "",
        data.phone?.trim() || "",
        data.address?.trim() || "",
        data.city?.trim() || "",
        opening,
        data.notes?.trim() || "",
        data.is_demo ?? 0,
        now,
        now,
      ]
    );

    if (opening !== 0) {
      await addSupplierLedgerEntry(db, {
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

    await writeAuditLog({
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

export async function createCustomer(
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
): Promise<number> {
  return withTransaction(async (db) => {
    const now = timestampPKT();
    const opening = roundMoney(data.opening_balance || 0);
    const creditLimit = roundMoney(data.credit_limit || 0);
    const customerId = await db.insert(
      `INSERT INTO customers (
        shop_name, owner_name, phone, address, area, city, opening_balance, credit_limit, notes, is_active, is_demo, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      [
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
        now,
      ]
    );

    if (opening !== 0) {
      await addCustomerLedgerEntry(db, {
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

    await writeAuditLog({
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

export async function createPurchase(input: CreatePurchaseInput, actor: Actor) {
  return withTransaction(async (db) => {
    if (!input.items || input.items.length === 0) {
      throw new Error("At least one egg category item is required for a purchase.");
    }

    const supplier = await db.get<{ id: number; name: string; business_name: string }>(
      "SELECT id, name, business_name FROM suppliers WHERE id = ?",
      [input.supplier_id]
    );
    if (!supplier) {
      throw new Error("Selected supplier does not exist.");
    }

    const purchaseDate = input.purchase_date || todayPKT();
    const invoiceNumber = await generateNextNumber(db, "purchase");
    const now = timestampPKT();

    let totalEggsAll = 0;
    let subtotal = 0;

    const computedItems = [];
    for (const item of input.items) {
      const cat = await getCategoryUnitConfig(item.category_id, db);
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

      computedItems.push({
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
      });
    }

    const discount = roundMoney(Math.max(0, input.discount || 0));
    const additionalExpenses = roundMoney(Math.max(0, input.additional_expenses || 0));
    const finalAmount = Math.max(0, addMoney(subMoney(subtotal, discount), additionalExpenses));
    const amountPaid = roundMoney(Math.max(0, input.amount_paid || 0));
    const remainingBalance = subMoney(finalAmount, amountPaid);
    const paymentMethod = input.payment_method || "Cash";
    const netAdjustment = subMoney(additionalExpenses, discount);

    const purchaseId = await db.insert(
      `INSERT INTO purchases (
        invoice_number, purchase_date, supplier_id, total_eggs, subtotal,
        discount, additional_expenses, final_amount, amount_paid, remaining_balance,
        payment_method, status, notes, is_demo, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`,
      [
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
        now,
      ]
    );

    for (const ci of computedItems) {
      const share = totalEggsAll > 0 ? (ci.total_eggs / totalEggsAll) * netAdjustment : 0;
      const landedLineCost = Math.max(0, ci.line_total + share);
      const costPerEgg = roundRate(landedLineCost / ci.total_eggs);

      await db.run(
        `INSERT INTO purchase_items (
          purchase_id, category_id, cartons, trays, dozens, pieces,
          total_eggs, rate_unit, purchase_rate, line_total, cost_per_egg
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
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
          costPerEgg,
        ]
      );

      await recordStockMovement(db, {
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

    await addSupplierLedgerEntry(db, {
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

    if (amountPaid > 0) {
      const receiptNumber = await generateNextNumber(db, "payment");
      const paymentId = await db.insert(
        `INSERT INTO payments (
          receipt_number, party_type, supplier_id, purchase_id, payment_date,
          amount, payment_method, reference_number, notes, status, is_demo, created_by, created_at
        ) VALUES (?, 'supplier', ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
        [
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
          now,
        ]
      );

      await addSupplierLedgerEntry(db, {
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

    await writeAuditLog({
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
      supplier_balance: await getSupplierBalance(supplier.id, db),
    };
  });
}

export async function cancelPurchase(purchaseId: number, reason: string, actor: Actor) {
  return withTransaction(async (db) => {
    const purchase = await db.get<Record<string, unknown>>(
      "SELECT * FROM purchases WHERE id = ?",
      [purchaseId]
    );
    if (!purchase) throw new Error("Purchase not found.");
    if (purchase.status === "cancelled") throw new Error("Purchase is already cancelled.");

    const items = await db.query<{ category_id: number; total_eggs: number; cost_per_egg: number }>(
      "SELECT category_id, total_eggs, cost_per_egg FROM purchase_items WHERE purchase_id = ?",
      [purchaseId]
    );

    const today = todayPKT();
    const invNo = String(purchase.invoice_number);

    for (const item of items) {
      await recordStockMovement(db, {
        categoryId: Number(item.category_id),
        movementDate: today,
        movementType: "purchase_reversal",
        quantityEggs: -Number(item.total_eggs),
        unitCostPerEgg: Number(item.cost_per_egg),
        referenceType: "purchase_reversal",
        referenceId: purchaseId,
        referenceNumber: invNo,
        notes: `Cancelled purchase ${invNo}: ${reason}`,
        isDemo: Number(purchase.is_demo || 0),
        createdBy: actor.id,
      });
    }

    await addSupplierLedgerEntry(db, {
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

    const linkedPayments = await db.query<{ id: number; receipt_number: string; amount: number }>(
      "SELECT id, receipt_number, amount FROM payments WHERE purchase_id = ? AND status = 'active'",
      [purchaseId]
    );
    for (const p of linkedPayments) {
      await db.run("UPDATE payments SET status = 'cancelled' WHERE id = ?", [p.id]);
      await addSupplierLedgerEntry(db, {
        supplierId: Number(purchase.supplier_id),
        entryDate: today,
        transactionType: "payment_reversal",
        referenceId: Number(p.id),
        referenceNumber: p.receipt_number,
        description: `Reversal of Payment (${p.receipt_number}) for Cancelled Purchase ${invNo}`,
        credit: Number(p.amount),
        debit: 0,
        isDemo: Number(purchase.is_demo || 0),
        createdBy: actor.id,
      });
    }

    await db.run("UPDATE purchases SET status = 'cancelled', notes = ?, updated_at = ? WHERE id = ?", [
      `${purchase.notes ? `${purchase.notes} | ` : ""}Cancelled: ${reason}`,
      timestampPKT(),
      purchaseId,
    ]);

    await writeAuditLog({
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

export async function createSale(input: CreateSaleInput, actor: Actor) {
  return withTransaction(async (db) => {
    if (!input.items || input.items.length === 0) {
      throw new Error("Add at least one egg item to create an invoice.");
    }

    const customer = await db.get<{ id: number; shop_name: string; credit_limit: number; is_active: number }>(
      "SELECT id, shop_name, credit_limit, is_active FROM customers WHERE id = ?",
      [input.customer_id]
    );
    if (!customer) throw new Error("Selected shop/customer does not exist.");

    const settings = await getSettings(db);
    const allowOverride = Boolean(input.override_stock) && Boolean(settings.allow_negative_stock_override);

    const saleDate = input.sale_date || todayPKT();
    const saleTime = timePKT();
    const invoiceNumber = await generateNextNumber(db, "invoice");
    const now = timestampPKT();

    const eggsByCat = new Map<number, number>();
    let totalEggsAll = 0;
    let subtotal = 0;

    const computedItems = [];
    for (const item of input.items) {
      const cat = await getCategoryUnitConfig(item.category_id, db);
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

      computedItems.push({
        category_id: cat.id,
        category_name: cat.name,
        quantity: qty,
        unit: item.unit,
        eggs_per_unit: perUnit,
        total_eggs: itemEggs,
        rate_per_unit: rate,
        line_total: lineTotal,
        unit_cost_per_egg: cat.avg_cost_per_egg,
      });
    }

    for (const [catId, neededEggs] of eggsByCat.entries()) {
      const cat = await getCategoryUnitConfig(catId, db);
      if (neededEggs > cat.current_stock_eggs && !allowOverride) {
        throw new Error(
          `Insufficient stock for ${cat.name}. Available: ${cat.current_stock_eggs} eggs, Requested: ${neededEggs} eggs. Enable Stock Override in Settings if authorized.`
        );
      }
    }

    const discount = roundMoney(Math.max(0, input.discount || 0));
    const grandTotal = Math.max(0, subMoney(subtotal, discount));
    const previousBalance = await getCustomerBalance(customer.id, db);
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

    const saleId = await db.insert(
      `INSERT INTO sales (
        invoice_number, sale_date, sale_time, customer_id, total_eggs,
        subtotal, discount, grand_total, previous_balance, total_payable,
        amount_received, remaining_balance, payment_method, payment_status,
        status, notes, override_stock, is_demo, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
      [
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
        now,
      ]
    );

    for (const ci of computedItems) {
      await db.run(
        `INSERT INTO sale_items (
          sale_id, category_id, quantity, unit, eggs_per_unit,
          total_eggs, rate_per_unit, line_total, unit_cost_per_egg
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          saleId,
          ci.category_id,
          ci.quantity,
          ci.unit,
          ci.eggs_per_unit,
          ci.total_eggs,
          ci.rate_per_unit,
          ci.line_total,
          ci.unit_cost_per_egg,
        ]
      );

      await recordStockMovement(db, {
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

    await addCustomerLedgerEntry(db, {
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

    if (amountReceived > 0) {
      const receiptNumber = await generateNextNumber(db, "payment");
      const paymentId = await db.insert(
        `INSERT INTO payments (
          receipt_number, party_type, customer_id, sale_id, payment_date,
          amount, payment_method, reference_number, notes, status, is_demo, created_by, created_at
        ) VALUES (?, 'customer', ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
        [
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
          now,
        ]
      );

      await addCustomerLedgerEntry(db, {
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

    const updatedBalance = await getCustomerBalance(customer.id, db);

    await writeAuditLog({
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

export async function cancelSale(saleId: number, reason: string, actor: Actor) {
  return withTransaction(async (db) => {
    const sale = await db.get<Record<string, unknown>>("SELECT * FROM sales WHERE id = ?", [saleId]);
    if (!sale) throw new Error("Sale invoice not found.");
    if (sale.status === "cancelled") throw new Error("Invoice is already cancelled.");

    const items = await db.query<{ category_id: number; total_eggs: number; unit_cost_per_egg: number }>(
      "SELECT category_id, total_eggs, unit_cost_per_egg FROM sale_items WHERE sale_id = ?",
      [saleId]
    );

    const today = todayPKT();
    const invNo = String(sale.invoice_number);

    for (const item of items) {
      await recordStockMovement(db, {
        categoryId: Number(item.category_id),
        movementDate: today,
        movementType: "sale_reversal",
        quantityEggs: Number(item.total_eggs),
        unitCostPerEgg: Number(item.unit_cost_per_egg),
        referenceType: "sale_reversal",
        referenceId: saleId,
        referenceNumber: invNo,
        notes: `Cancelled invoice ${invNo}: ${reason}`,
        isDemo: Number(sale.is_demo || 0),
        createdBy: actor.id,
      });
    }

    await addCustomerLedgerEntry(db, {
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

    const linkedPayments = await db.query<{ id: number; receipt_number: string; amount: number }>(
      "SELECT id, receipt_number, amount FROM payments WHERE sale_id = ? AND status = 'active'",
      [saleId]
    );
    for (const p of linkedPayments) {
      await db.run("UPDATE payments SET status = 'cancelled' WHERE id = ?", [p.id]);
      await addCustomerLedgerEntry(db, {
        customerId: Number(sale.customer_id),
        entryDate: today,
        transactionType: "payment_reversal",
        referenceId: Number(p.id),
        referenceNumber: p.receipt_number,
        description: `Reversal of Payment (${p.receipt_number}) for Cancelled Invoice ${invNo}`,
        debit: Number(p.amount),
        credit: 0,
        isDemo: Number(sale.is_demo || 0),
        createdBy: actor.id,
      });
    }

    await db.run("UPDATE sales SET status = 'cancelled', notes = ?, updated_at = ? WHERE id = ?", [
      `${sale.notes ? `${sale.notes} | ` : ""}Cancelled: ${reason}`,
      timestampPKT(),
      saleId,
    ]);

    await writeAuditLog({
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

export async function editSale(saleId: number, input: CreateSaleInput, actor: Actor) {
  return withTransaction(async (db) => {
    const existing = await db.get<Record<string, unknown>>("SELECT * FROM sales WHERE id = ?", [saleId]);
    if (!existing) throw new Error("Sale invoice not found.");
    if (existing.status === "cancelled") {
      throw new Error("Cannot edit a cancelled invoice.");
    }
    if (!input.items || input.items.length === 0) {
      throw new Error("Invoice must contain at least one egg item.");
    }

    const invNo = String(existing.invoice_number);
    const oldItems = await db.query<{ category_id: number; total_eggs: number; unit_cost_per_egg: number }>(
      "SELECT category_id, total_eggs, unit_cost_per_egg FROM sale_items WHERE sale_id = ?",
      [saleId]
    );

    const editDate = input.sale_date || String(existing.sale_date);

    for (const item of oldItems) {
      await recordStockMovement(db, {
        categoryId: Number(item.category_id),
        movementDate: editDate,
        movementType: "sale_reversal",
        quantityEggs: Number(item.total_eggs),
        unitCostPerEgg: Number(item.unit_cost_per_egg),
        referenceType: "sale_edit_reversal",
        referenceId: saleId,
        referenceNumber: invNo,
        notes: `Edit reversal for ${invNo}`,
        isDemo: Number(existing.is_demo || 0),
        createdBy: actor.id,
      });
    }

    await addCustomerLedgerEntry(db, {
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

    const oldPayments = await db.query<{ id: number; receipt_number: string; amount: number }>(
      "SELECT id, receipt_number, amount FROM payments WHERE sale_id = ? AND status = 'active'",
      [saleId]
    );
    for (const p of oldPayments) {
      await db.run("UPDATE payments SET status = 'cancelled' WHERE id = ?", [p.id]);
      await addCustomerLedgerEntry(db, {
        customerId: Number(existing.customer_id),
        entryDate: editDate,
        transactionType: "payment_reversal",
        referenceId: Number(p.id),
        referenceNumber: p.receipt_number,
        description: `Edit Reversal of Payment (${p.receipt_number}) on ${invNo}`,
        debit: Number(p.amount),
        credit: 0,
        isDemo: Number(existing.is_demo || 0),
        createdBy: actor.id,
      });
    }

    const settings = await getSettings(db);
    const allowOverride = Boolean(input.override_stock) && Boolean(settings.allow_negative_stock_override);
    const customer = await db.get<{ id: number; shop_name: string }>(
      "SELECT id, shop_name FROM customers WHERE id = ?",
      [input.customer_id]
    );
    if (!customer) throw new Error("Selected customer not found.");

    const eggsByCat = new Map<number, number>();
    let totalEggsAll = 0;
    let subtotal = 0;

    const computedItems = [];
    for (const item of input.items) {
      const cat = await getCategoryUnitConfig(item.category_id, db);
      const qty = Number(item.quantity);
      if (!Number.isFinite(qty) || qty <= 0) throw new Error(`Invalid quantity for ${cat.name}.`);
      const rate = roundMoney(item.rate_per_unit);
      const perUnit = eggsPerUnit(item.unit, cat);
      const itemEggs = toIndividualEggs(qty, item.unit, cat);
      const lineTotal = mulMoney(rate, qty);

      eggsByCat.set(cat.id, (eggsByCat.get(cat.id) || 0) + itemEggs);
      totalEggsAll += itemEggs;
      subtotal = addMoney(subtotal, lineTotal);

      computedItems.push({
        category_id: cat.id,
        quantity: qty,
        unit: item.unit,
        eggs_per_unit: perUnit,
        total_eggs: itemEggs,
        rate_per_unit: rate,
        line_total: lineTotal,
        unit_cost_per_egg: cat.avg_cost_per_egg,
      });
    }

    for (const [catId, neededEggs] of eggsByCat.entries()) {
      const cat = await getCategoryUnitConfig(catId, db);
      if (neededEggs > cat.current_stock_eggs && !allowOverride) {
        throw new Error(
          `Insufficient stock for ${cat.name}. Available: ${cat.current_stock_eggs} eggs, Requested: ${neededEggs} eggs.`
        );
      }
    }

    const discount = roundMoney(Math.max(0, input.discount || 0));
    const grandTotal = Math.max(0, subMoney(subtotal, discount));
    const previousBalance = await getCustomerBalance(customer.id, db);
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
    await db.run(
      `UPDATE sales SET
        sale_date = ?, customer_id = ?, total_eggs = ?, subtotal = ?, discount = ?,
        grand_total = ?, previous_balance = ?, total_payable = ?, amount_received = ?,
        remaining_balance = ?, payment_method = ?, payment_status = ?, notes = ?,
        override_stock = ?, updated_at = ?
      WHERE id = ?`,
      [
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
        saleId,
      ]
    );

    await db.run("DELETE FROM sale_items WHERE sale_id = ?", [saleId]);

    for (const ci of computedItems) {
      await db.run(
        `INSERT INTO sale_items (
          sale_id, category_id, quantity, unit, eggs_per_unit,
          total_eggs, rate_per_unit, line_total, unit_cost_per_egg
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          saleId,
          ci.category_id,
          ci.quantity,
          ci.unit,
          ci.eggs_per_unit,
          ci.total_eggs,
          ci.rate_per_unit,
          ci.line_total,
          ci.unit_cost_per_egg,
        ]
      );
      await recordStockMovement(db, {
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

    await addCustomerLedgerEntry(db, {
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
      const receiptNumber = await generateNextNumber(db, "payment");
      const paymentId = await db.insert(
        `INSERT INTO payments (
          receipt_number, party_type, customer_id, sale_id, payment_date,
          amount, payment_method, reference_number, notes, status, is_demo, created_by, created_at
        ) VALUES (?, 'customer', ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
        [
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
          now,
        ]
      );
      await addCustomerLedgerEntry(db, {
        customerId: customer.id,
        entryDate: editDate,
        transactionType: "payment",
        referenceId: paymentId,
        referenceNumber: receiptNumber,
        description: `Payment Received (Updated ${invNo}) via ${paymentMethod}`,
        debit: 0,
        credit: amountReceived,
        isDemo: Number(existing.is_demo || 0),
        createdBy: actor.id,
      });
    }

    await writeAuditLog({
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
      remaining_balance: await getCustomerBalance(customer.id, db),
    };
  });
}

/* ============================================================================
   PAYMENTS (CUSTOMER RECOVERY & SUPPLIER PAYMENTS)
   ============================================================================ */

export async function recordPayment(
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
  return withTransaction(async (db) => {
    const amount = roundMoney(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error("Payment amount must be greater than zero.");
    }
    const paymentDate = input.payment_date || todayPKT();
    const receiptNumber = await generateNextNumber(db, "payment");
    const now = timestampPKT();

    if (input.party_type === "customer") {
      if (!input.customer_id) throw new Error("Select a shop/customer.");
      const cust = await db.get<{ id: number; shop_name: string }>(
        "SELECT id, shop_name FROM customers WHERE id = ?",
        [input.customer_id]
      );
      if (!cust) throw new Error("Selected customer not found.");

      const paymentId = await db.insert(
        `INSERT INTO payments (
          receipt_number, party_type, customer_id, payment_date, amount,
          payment_method, reference_number, notes, status, is_demo, created_by, created_at
        ) VALUES (?, 'customer', ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
        [
          receiptNumber,
          cust.id,
          paymentDate,
          amount,
          input.payment_method || "Cash",
          input.reference_number?.trim() || "",
          input.notes?.trim() || "",
          input.is_demo ?? 0,
          actor.id,
          now,
        ]
      );

      const newBalance = await addCustomerLedgerEntry(db, {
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

      await writeAuditLog({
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
      const sup = await db.get<{ id: number; name: string }>(
        "SELECT id, name FROM suppliers WHERE id = ?",
        [input.supplier_id]
      );
      if (!sup) throw new Error("Selected supplier not found.");

      const paymentId = await db.insert(
        `INSERT INTO payments (
          receipt_number, party_type, supplier_id, payment_date, amount,
          payment_method, reference_number, notes, status, is_demo, created_by, created_at
        ) VALUES (?, 'supplier', ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
        [
          receiptNumber,
          sup.id,
          paymentDate,
          amount,
          input.payment_method || "Cash",
          input.reference_number?.trim() || "",
          input.notes?.trim() || "",
          input.is_demo ?? 0,
          actor.id,
          now,
        ]
      );

      const newBalance = await addSupplierLedgerEntry(db, {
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

      await writeAuditLog({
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

export async function cancelPayment(paymentId: number, reason: string, actor: Actor) {
  return withTransaction(async (db) => {
    const pay = await db.get<Record<string, unknown>>("SELECT * FROM payments WHERE id = ?", [paymentId]);
    if (!pay) throw new Error("Payment record not found.");
    if (pay.status === "cancelled") throw new Error("Payment is already cancelled.");

    const today = todayPKT();
    const receiptNo = String(pay.receipt_number);
    const amount = Number(pay.amount);

    await db.run("UPDATE payments SET status = 'cancelled', notes = ? WHERE id = ?", [
      `${pay.notes ? `${pay.notes} | ` : ""}Cancelled: ${reason}`,
      paymentId,
    ]);

    if (pay.party_type === "customer" && pay.customer_id) {
      await addCustomerLedgerEntry(db, {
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
      await addSupplierLedgerEntry(db, {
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

    await writeAuditLog({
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

export async function createStockAdjustment(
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
  return withTransaction(async (db) => {
    const cat = await getCategoryUnitConfig(input.category_id, db);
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

    const adjId = await db.insert(
      `INSERT INTO stock_adjustments (
        category_id, adjustment_date, adjustment_type, cartons, trays, dozens, pieces,
        quantity_eggs, unit_cost_per_egg, total_cost, reason, notes, is_demo, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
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
        timestampPKT(),
      ]
    );

    const movementType =
      input.adjustment_type === "opening"
        ? "opening"
        : input.adjustment_type === "damage"
          ? "damage"
          : input.adjustment_type === "add"
            ? "adjustment_in"
            : "adjustment_out";

    const mv = await recordStockMovement(db, {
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

    await writeAuditLog({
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

export async function createReturnOrDamage(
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
  return withTransaction(async (db) => {
    const cat = await getCategoryUnitConfig(input.category_id, db);
    const qty = Number(input.quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new Error("Quantity must be greater than zero.");
    }
    const totalEggs = toIndividualEggs(qty, input.unit, cat);
    if (totalEggs <= 0) throw new Error("Total eggs must be at least 1.");

    const returnDate = input.return_date || todayPKT();
    const returnNumber = await generateNextNumber(db, "return");
    const unitCost =
      cat.avg_cost_per_egg > 0
        ? cat.avg_cost_per_egg
        : roundRate(cat.default_purchase_rate_tray / cat.trayEggs);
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

    const returnId = await db.insert(
      `INSERT INTO returns (
        return_number, return_type, return_date, customer_id, supplier_id,
        original_sale_id, original_purchase_id, category_id, quantity, unit,
        total_eggs, is_saleable, refund_amount, unit_cost_per_egg, total_cost,
        reason, notes, status, is_demo, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
      [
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
        timestampPKT(),
      ]
    );

    if (input.return_type === "customer_return") {
      if (isSaleable === 1) {
        await recordStockMovement(db, {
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
        await addCustomerLedgerEntry(db, {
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
      await recordStockMovement(db, {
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
        await addSupplierLedgerEntry(db, {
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
      await recordStockMovement(db, {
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

    await writeAuditLog({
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

export async function hasDemoData(): Promise<boolean> {
  const db = await getDb();
  const s = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM suppliers WHERE is_demo = 1");
  const c = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM customers WHERE is_demo = 1");
  return Number(s?.c || 0) > 0 || Number(c?.c || 0) > 0;
}

export async function clearDemoData(actor: Actor): Promise<{ ok: boolean; message: string }> {
  return withTransaction(async (db) => {
    await db.run("DELETE FROM payments WHERE is_demo = 1");
    await db.run("DELETE FROM customer_ledger WHERE is_demo = 1");
    await db.run("DELETE FROM supplier_ledger WHERE is_demo = 1");
    await db.run("DELETE FROM sale_items WHERE sale_id IN (SELECT id FROM sales WHERE is_demo = 1)");
    await db.run("DELETE FROM sales WHERE is_demo = 1");
    await db.run("DELETE FROM purchase_items WHERE purchase_id IN (SELECT id FROM purchases WHERE is_demo = 1)");
    await db.run("DELETE FROM purchases WHERE is_demo = 1");
    await db.run("DELETE FROM returns WHERE is_demo = 1");
    await db.run("DELETE FROM stock_adjustments WHERE is_demo = 1");
    await db.run("DELETE FROM stock_movements WHERE is_demo = 1");
    await db.run("DELETE FROM expenses WHERE is_demo = 1");
    await db.run("DELETE FROM customers WHERE is_demo = 1");
    await db.run("DELETE FROM suppliers WHERE is_demo = 1");

    const cats = await db.query<{ id: number; default_purchase_rate_tray: number; tray_eggs: number }>(
      "SELECT id, default_purchase_rate_tray, tray_eggs FROM egg_categories"
    );
    for (const cat of cats) {
      const sumRow = await db.get<{ total: number }>(
        "SELECT COALESCE(SUM(quantity_eggs), 0) AS total FROM stock_movements WHERE category_id = ?",
        [cat.id]
      );
      const lastCostRow = await db.get<{ unit_cost_per_egg: number }>(
        `SELECT unit_cost_per_egg FROM stock_movements
         WHERE category_id = ? AND quantity_eggs > 0 AND unit_cost_per_egg > 0
         ORDER BY id DESC LIMIT 1`,
        [cat.id]
      );
      const avgCost = lastCostRow
        ? Number(lastCostRow.unit_cost_per_egg)
        : roundRate(Number(cat.default_purchase_rate_tray) / Math.max(1, Number(cat.tray_eggs)));

      await db.run(
        "UPDATE egg_categories SET current_stock_eggs = ?, avg_cost_per_egg = ?, updated_at = ? WHERE id = ?",
        [Number(sumRow?.total || 0), avgCost, timestampPKT(), cat.id]
      );
    }

    const remCustomers = await db.query<{ id: number }>("SELECT id FROM customers");
    for (const c of remCustomers) await recalculateCustomerLedger(c.id, db);
    const remSuppliers = await db.query<{ id: number }>("SELECT id FROM suppliers");
    for (const s of remSuppliers) await recalculateSupplierLedger(s.id, db);

    await writeAuditLog({
      userId: actor.id,
      username: actor.username,
      action: "CLEAR_DEMO_DATA",
      entityType: "system",
      details: { message: "Removed all sample demo records" },
    });

    return { ok: true, message: "All sample demo data has been cleanly removed." };
  });
}

export async function seedDemoData(actor: Actor): Promise<{ ok: boolean; message: string }> {
  if (await hasDemoData()) {
    return { ok: true, message: "Sample demo data is already loaded." };
  }

  return withTransaction(async (db) => {
    const today = todayPKT();
    const cats = await db.query<{ id: number; name: string }>(
      "SELECT id, name FROM egg_categories ORDER BY sort_order ASC"
    );
    const catByName = (name: string) => cats.find((c) => c.name === name)?.id || cats[0].id;
    const smallId = catByName("Small Eggs");
    const medId = catByName("Medium Eggs");
    const largeId = catByName("Large Eggs");
    const jumboId = catByName("Jumbo Eggs");
    const desiId = catByName("Desi Eggs");

    const sup1 = await createSupplier(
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
    const sup2 = await createSupplier(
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

    await createPurchase(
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

    await createPurchase(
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

    const shop1 = await createCustomer(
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
    const shop2 = await createCustomer(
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
    const shop3 = await createCustomer(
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
    const shop4 = await createCustomer(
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

    await createSale(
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

    await createSale(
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

    await createSale(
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

    await createSale(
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

    await recordPayment(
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

    await createReturnOrDamage(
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

    const now = timestampPKT();
    await db.run(
      `INSERT INTO expenses (expense_date, category, description, amount, payment_method, notes, status, is_demo, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', 1, ?, ?)`,
      [today, "Fuel", "Delivery Suzuki Pickup Petrol", 2200, "Cash", "Morning route", actor.id, now]
    );
    await db.run(
      `INSERT INTO expenses (expense_date, category, description, amount, payment_method, notes, status, is_demo, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', 1, ?, ?)`,
      [today, "Loading / Unloading", "Farm truck unloading labour", 1500, "Cash", "2 helpers", actor.id, now]
    );

    await writeAuditLog({
      userId: actor.id,
      username: actor.username,
      action: "SEED_DEMO_DATA",
      entityType: "system",
      details: { message: "Loaded realistic Pakistani egg distribution demo dataset" },
    });

    return { ok: true, message: "Realistic sample business data loaded successfully." };
  });
}
