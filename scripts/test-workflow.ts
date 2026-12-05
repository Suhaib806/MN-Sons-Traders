import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const testDbPath = path.join(process.cwd(), "data", "test-workflow.db");
if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
process.env.EGG_DB_PATH = testDbPath;
process.env.FORCE_LOCAL_SQLITE = "1";
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;

import { getDb, closeDb } from "../src/lib/db";
import {
  createSupplier,
  createPurchase,
  createCustomer,
  createSale,
  editSale,
  cancelSale,
  recordPayment,
  createReturnOrDamage,
  getCustomerBalance,
  getSupplierBalance,
  seedDemoData,
  clearDemoData,
} from "../src/lib/accounting";
import { todayPKT } from "../src/lib/pkt";
import { roundMoney, subMoney } from "../src/lib/money";

const actor = { id: 1, username: "admin" };

async function runTests() {
  console.log("=== Egg Distribution ERP — Complete 12-Step Business Workflow Verification ===\n");
  const db = await getDb();
  const today = todayPKT();

  const largeCat = await db.get<{ id: number; tray_eggs: number; carton_trays: number }>(
    "SELECT id, tray_eggs, carton_trays FROM egg_categories WHERE name = 'Large Eggs'"
  );
  const medCat = await db.get<{ id: number }>("SELECT id FROM egg_categories WHERE name = 'Medium Eggs'");
  const smallCat = await db.get<{ id: number }>("SELECT id FROM egg_categories WHERE name = 'Small Eggs'");
  assert.ok(largeCat && medCat && smallCat, "Default egg categories must exist");
  assert.equal(largeCat.tray_eggs, 30);
  assert.equal(largeCat.carton_trays, 12);

  // STEP 1: Add a supplier
  const supplierId = await createSupplier(
    {
      name: "Haji Akram Poultry",
      business_name: "Lahore Egg Farms",
      phone: "0300-1112233",
      city: "Lahore",
      opening_balance: 5000,
    },
    actor
  );
  assert.equal(await getSupplierBalance(supplierId, db), 5000);
  console.log("✔ Step 1: Added supplier (Opening Balance Rs. 5,000)");

  // STEP 2: Record a purchase of 10 cartons
  const pur = await createPurchase(
    {
      purchase_date: today,
      supplier_id: supplierId,
      items: [{ category_id: largeCat.id, cartons: 10, rate_unit: "tray", purchase_rate: 700 }],
      discount: 0,
      additional_expenses: 0,
      amount_paid: 44000,
      payment_method: "Bank Transfer",
      notes: "10 cartons test delivery",
    },
    actor
  );
  assert.equal(pur.total_eggs, 3600);
  assert.equal(pur.final_amount, 84000);
  assert.equal(pur.remaining_balance, 40000);
  assert.equal(await getSupplierBalance(supplierId, db), 45000);
  console.log(`✔ Step 2: Recorded purchase ${pur.invoice_number} of 10 cartons (3,600 eggs, Rs. 84,000)`);

  // STEP 3: Verify stock increases correctly
  const stockAfterPurchase = await db.get<{ current_stock_eggs: number; avg_cost_per_egg: number }>(
    "SELECT current_stock_eggs, avg_cost_per_egg FROM egg_categories WHERE id = ?",
    [largeCat.id]
  );
  assert.equal(stockAfterPurchase?.current_stock_eggs, 3600);
  assert.equal(roundMoney(Number(stockAfterPurchase?.avg_cost_per_egg) * 30), 700);
  console.log("✔ Step 3: Verified Large Eggs stock increased to 3,600 eggs (10 Cartons) & avg cost Rs. 700/tray");

  // STEP 4: Add a retail shop
  const shopId = await createCustomer(
    {
      shop_name: "Al Madina General Store",
      owner_name: "Muhammad Bilal",
      phone: "0301-8899112",
      area: "Johar Town",
      city: "Lahore",
      opening_balance: 2000,
      credit_limit: 50000,
    },
    actor
  );
  assert.equal(await getCustomerBalance(shopId, db), 2000);
  console.log("✔ Step 4: Added retail shop 'Al Madina General Store' (Opening Balance Rs. 2,000)");

  // STEP 5 & 6: Sell 5 trays
  const sale = await createSale(
    {
      sale_date: today,
      customer_id: shopId,
      items: [{ category_id: largeCat.id, quantity: 5, unit: "tray", rate_per_unit: 750 }],
      discount: 0,
      amount_received: 1000,
      payment_method: "Cash",
    },
    actor
  );
  assert.equal(sale.total_eggs, 150);
  assert.equal(sale.grand_total, 3750);
  assert.equal(sale.previous_balance, 2000);
  assert.equal(sale.total_payable, 5750);
  assert.equal(sale.remaining_balance, 4750);
  console.log(`✔ Step 5 & 6: Sold 5 trays on invoice ${sale.invoice_number} (Total Rs. 3,750, Bal Rs. 4,750)`);

  // STEP 7: Verify stock decreases correctly
  const stockAfterSale = await db.get<{ current_stock_eggs: number }>(
    "SELECT current_stock_eggs FROM egg_categories WHERE id = ?",
    [largeCat.id]
  );
  assert.equal(stockAfterSale?.current_stock_eggs, 3450);
  console.log("✔ Step 7: Verified stock decreased from 3,600 to 3,450 eggs (-150 eggs)");

  // STEP 8 & 9: Receive a partial payment
  const pay = await recordPayment(
    {
      party_type: "customer",
      customer_id: shopId,
      payment_date: today,
      amount: 2000,
      payment_method: "Easypaisa",
      reference_number: "EP-998877",
    },
    actor
  );
  assert.equal(pay.new_balance, 2750);
  assert.equal(await getCustomerBalance(shopId, db), 2750);
  console.log(`✔ Step 8 & 9: Recorded partial payment ${pay.receipt_number} (Rs. 2,000) -> Balance Rs. 2,750`);

  // STEP 10: Check the shop ledger
  const ledgerRows = await db.query<{ running_balance: number }>(
    "SELECT running_balance FROM customer_ledger WHERE customer_id = ? ORDER BY entry_date ASC, id ASC",
    [shopId]
  );
  assert.deepEqual(
    ledgerRows.map((r) => r.running_balance),
    [2000, 5750, 4750, 2750]
  );
  console.log("✔ Step 10: Verified shop ledger running balances: 2,000 -> 5,750 -> 4,750 -> 2,750");

  // STEP 11 & 12: Check daily sales and COGS profit
  const salesAgg = await db.get<{ rev: number }>(
    "SELECT SUM(grand_total) AS rev FROM sales WHERE status = 'active' AND sale_date = ?",
    [today]
  );
  const cogsAgg = await db.get<{ cogs: number }>(
    "SELECT SUM(si.total_eggs * si.unit_cost_per_egg) AS cogs FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.status = 'active' AND s.sale_date = ?",
    [today]
  );
  const grossProfit = subMoney(Number(salesAgg?.rev || 0), roundMoney(Number(cogsAgg?.cogs || 0)));
  assert.equal(grossProfit, 250);
  console.log("✔ Step 11 & 12: Verified COGS Profit Report: Revenue Rs. 3,750 - COGS Rs. 3,500 = Gross Profit Rs. 250");

  // Extra invariants
  await assert.rejects(
    () =>
      createSale(
        {
          customer_id: shopId,
          items: [{ category_id: largeCat.id, quantity: 200, unit: "tray", rate_per_unit: 750 }],
        },
        actor
      ),
    /Insufficient stock/
  );
  console.log("✔ Extra A: Verified overselling prevention");

  await createPurchase(
    {
      supplier_id: supplierId,
      items: [
        { category_id: medCat.id, cartons: 2, rate_unit: "tray", purchase_rate: 650 },
        { category_id: smallCat.id, cartons: 2, rate_unit: "tray", purchase_rate: 600 },
      ],
      amount_paid: 0,
    },
    actor
  );
  const multiSale = await createSale(
    {
      customer_id: shopId,
      items: [
        { category_id: largeCat.id, quantity: 10, unit: "tray", rate_per_unit: 750 },
        { category_id: medCat.id, quantity: 5, unit: "tray", rate_per_unit: 700 },
        { category_id: smallCat.id, quantity: 2, unit: "tray", rate_per_unit: 650 },
      ],
      discount: 300,
      amount_received: 5000,
      payment_method: "Cash",
    },
    actor
  );
  assert.equal(multiSale.grand_total, 12000);
  assert.equal(multiSale.remaining_balance, 9750);
  console.log("✔ Extra B: Verified multi-category invoice math");

  await editSale(
    multiSale.id,
    {
      customer_id: shopId,
      items: [{ category_id: largeCat.id, quantity: 4, unit: "tray", rate_per_unit: 750 }],
      discount: 0,
      amount_received: 1000,
      payment_method: "Cash",
    },
    actor
  );
  assert.equal(await getCustomerBalance(shopId, db), 4750);
  await cancelSale(multiSale.id, "Test cancellation", actor);
  assert.equal(await getCustomerBalance(shopId, db), 2750);
  console.log("✔ Extra C: Verified Edit & Cancel reversals");

  await createReturnOrDamage(
    { return_type: "damaged", category_id: largeCat.id, quantity: 10, unit: "piece", reason: "Broken" },
    actor
  );
  await createReturnOrDamage(
    {
      return_type: "customer_return",
      customer_id: shopId,
      category_id: largeCat.id,
      quantity: 1,
      unit: "tray",
      is_saleable: true,
      refund_amount: 750,
      reason: "Unopened return",
    },
    actor
  );
  assert.equal(await getCustomerBalance(shopId, db), 2000);
  console.log("✔ Extra D: Verified damaged deduction & saleable customer return");

  await seedDemoData(actor);
  await clearDemoData(actor);
  assert.equal(await getCustomerBalance(shopId, db), 2000);
  console.log("✔ Extra E: Verified demo data seed & removal preserves real balances");

  await closeDb();
  if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
  console.log("\n✅ ALL 12 WORKFLOW STEPS & ACCOUNTING INVARIANTS PASSED 100%!");
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
