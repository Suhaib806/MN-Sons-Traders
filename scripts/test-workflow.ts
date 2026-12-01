import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// Isolate test database so real business data is untouched
const testDbPath = path.join(process.cwd(), "data", "test-workflow.db");
if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
process.env.EGG_DB_PATH = testDbPath;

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

function runTests() {
  console.log("=== Egg Distribution ERP — Complete 12-Step Business Workflow Verification ===\n");
  const db = getDb();
  const today = todayPKT();

  const largeCat = db.prepare("SELECT id, tray_eggs, carton_trays FROM egg_categories WHERE name = 'Large Eggs'").get() as {
    id: number;
    tray_eggs: number;
    carton_trays: number;
  };
  const medCat = db.prepare("SELECT id FROM egg_categories WHERE name = 'Medium Eggs'").get() as { id: number };
  const smallCat = db.prepare("SELECT id FROM egg_categories WHERE name = 'Small Eggs'").get() as { id: number };
  assert.ok(largeCat, "Large Eggs category must exist");
  assert.equal(largeCat.tray_eggs, 30);
  assert.equal(largeCat.carton_trays, 12);

  // STEP 1: Add a supplier
  const supplierId = createSupplier(
    {
      name: "Haji Akram Poultry",
      business_name: "Lahore Egg Farms",
      phone: "0300-1112233",
      city: "Lahore",
      opening_balance: 5000,
    },
    actor
  );
  assert.equal(getSupplierBalance(supplierId, db), 5000, "Supplier opening balance must be Rs. 5,000");
  console.log("✔ Step 1: Added supplier (Opening Balance Rs. 5,000)");

  // STEP 2: Record a purchase of 10 cartons (10 * 12 trays = 120 trays = 3,600 eggs) @ Rs. 700/tray = Rs. 84,000
  const pur = createPurchase(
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
  assert.equal(pur.total_eggs, 3600, "10 cartons must normalize to exactly 3,600 individual eggs");
  assert.equal(pur.final_amount, 84000, "120 trays * Rs. 700 must equal Rs. 84,000");
  assert.equal(pur.remaining_balance, 40000, "Remaining purchase credit must be Rs. 40,000");
  assert.equal(getSupplierBalance(supplierId, db), 45000, "Supplier ledger balance must be 5,000 + 84,000 - 44,000 = 45,000");
  console.log(`✔ Step 2: Recorded purchase ${pur.invoice_number} of 10 cartons (3,600 eggs, Rs. 84,000)`);

  // STEP 3: Verify stock increases correctly
  const stockAfterPurchase = db
    .prepare("SELECT current_stock_eggs, avg_cost_per_egg FROM egg_categories WHERE id = ?")
    .get(largeCat.id) as { current_stock_eggs: number; avg_cost_per_egg: number };
  assert.equal(stockAfterPurchase.current_stock_eggs, 3600, "Stock must be exactly 3,600 eggs");
  assert.equal(roundMoney(stockAfterPurchase.avg_cost_per_egg * 30), 700, "Weighted average cost per tray must be Rs. 700");
  console.log("✔ Step 3: Verified Large Eggs stock increased to 3,600 eggs (10 Cartons) & avg cost Rs. 700/tray");

  // STEP 4: Add a retail shop
  const shopId = createCustomer(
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
  assert.equal(getCustomerBalance(shopId, db), 2000, "Shop opening balance must be Rs. 2,000");
  console.log("✔ Step 4: Added retail shop 'Al Madina General Store' (Opening Balance Rs. 2,000)");

  // STEP 5 & 6: Sell 5 trays (150 eggs) @ Rs. 750/tray = Rs. 3,750, receive Rs. 1,000 on invoice
  const sale = createSale(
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
  assert.equal(sale.total_eggs, 150, "5 trays must equal 150 eggs");
  assert.equal(sale.grand_total, 3750, "5 trays * Rs. 750 = Rs. 3,750");
  assert.equal(sale.previous_balance, 2000, "Previous balance must be Rs. 2,000");
  assert.equal(sale.total_payable, 5750, "Total payable must be 2,000 + 3,750 = Rs. 5,750");
  assert.equal(sale.remaining_balance, 4750, "Remaining balance must be 5,750 - 1,000 = Rs. 4,750");
  console.log(`✔ Step 5 & 6: Sold 5 trays on invoice ${sale.invoice_number} (Total Rs. 3,750, Payable Rs. 5,750, Recv Rs. 1,000, Bal Rs. 4,750)`);

  // STEP 7: Verify stock decreases correctly
  const stockAfterSale = (
    db.prepare("SELECT current_stock_eggs FROM egg_categories WHERE id = ?").get(largeCat.id) as {
      current_stock_eggs: number;
    }
  ).current_stock_eggs;
  assert.equal(stockAfterSale, 3450, "Stock must decrease from 3,600 to 3,450 eggs");
  console.log("✔ Step 7: Verified stock decreased from 3,600 to 3,450 eggs (-150 eggs)");

  // STEP 8 & 9: Receive a partial recovery payment of Rs. 2,000 & verify balance updates
  const pay = recordPayment(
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
  assert.equal(pay.new_balance, 2750, "After Rs. 2,000 partial recovery, balance must be Rs. 2,750");
  assert.equal(getCustomerBalance(shopId, db), 2750, "Ledger-computed customer balance must be Rs. 2,750");
  console.log(`✔ Step 8 & 9: Recorded partial payment ${pay.receipt_number} (Rs. 2,000) -> Shop balance updated to Rs. 2,750`);

  // STEP 10: Check the shop ledger
  const ledgerRows = db
    .prepare("SELECT transaction_type, debit, credit, running_balance FROM customer_ledger WHERE customer_id = ? ORDER BY entry_date ASC, id ASC")
    .all(shopId) as Array<{ transaction_type: string; debit: number; credit: number; running_balance: number }>;
  assert.equal(ledgerRows.length, 4, "Ledger should have 4 entries (opening, sale, upfront payment, partial recovery)");
  assert.deepEqual(
    ledgerRows.map((r) => r.running_balance),
    [2000, 5750, 4750, 2750],
    "Running balances must match exact accounting trail [2000, 5750, 4750, 2750]"
  );
  console.log("✔ Step 10: Verified shop ledger running balances: 2,000 -> 5,750 -> 4,750 -> 2,750");

  // STEP 11 & 12: Check daily sales and COGS-based profit calculation
  // 5 trays sold at Rs. 750 = Rs. 3,750; COGS = 5 trays * Rs. 700 = Rs. 3,500; Gross Profit = Rs. 250!
  const salesAgg = db
    .prepare("SELECT SUM(grand_total) AS rev FROM sales WHERE status = 'active' AND sale_date = ?")
    .get(today) as { rev: number };
  const cogsAgg = db
    .prepare("SELECT SUM(si.total_eggs * si.unit_cost_per_egg) AS cogs FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.status = 'active' AND s.sale_date = ?")
    .get(today) as { cogs: number };
  const grossProfit = subMoney(salesAgg.rev, roundMoney(cogsAgg.cogs));
  assert.equal(salesAgg.rev, 3750, "Daily revenue must be Rs. 3,750");
  assert.equal(roundMoney(cogsAgg.cogs), 3500, "COGS for 150 eggs @ Rs. 700/30 must be Rs. 3,500");
  assert.equal(grossProfit, 250, "Exact COGS Gross Profit must be Rs. 250 (NOT sales minus purchase cash paid!)");
  console.log("✔ Step 11 & 12: Verified COGS Profit Report: Revenue Rs. 3,750 - COGS Rs. 3,500 = Gross Profit Rs. 250");

  // EXTRA MANDATORY INVARIANT TESTS:
  // A. Prevent overselling beyond stock
  assert.throws(
    () =>
      createSale(
        {
          customer_id: shopId,
          items: [{ category_id: largeCat.id, quantity: 200, unit: "tray", rate_per_unit: 750 }],
        },
        actor
      ),
    /Insufficient stock/,
    "Must block selling more eggs than available stock when override is off"
  );
  console.log("✔ Extra A: Verified overselling prevention blocks insufficient stock sales");

  // B. Section 7 exact Al Madina multi-line example (10 Large @750 + 5 Med @700 + 2 Small @650 - 300 disc = 12,000)
  createPurchase(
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
  const multiSale = createSale(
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
  assert.equal(multiSale.subtotal, 12300);
  assert.equal(multiSale.grand_total, 12000);
  assert.equal(multiSale.previous_balance, 2750);
  assert.equal(multiSale.total_payable, 14750);
  assert.equal(multiSale.remaining_balance, 9750);
  console.log("✔ Extra B: Verified multi-category invoice math (Subtotal 12,300 - Disc 300 = 12,000)");

  // C. Edit invoice reversal + re-application, then cancel invoice full reversal
  editSale(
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
  assert.equal(getCustomerBalance(shopId, db), 4750, "After editing invoice to Rs. 3,000 with Rs. 1,000 paid: 2750 + 3000 - 1000 = 4750");
  cancelSale(multiSale.id, "Test cancellation", actor);
  assert.equal(getCustomerBalance(shopId, db), 2750, "After cancelling invoice, shop balance must return to exactly Rs. 2,750");
  const stockAfterReversal = (
    db.prepare("SELECT current_stock_eggs FROM egg_categories WHERE id = ?").get(largeCat.id) as {
      current_stock_eggs: number;
    }
  ).current_stock_eggs;
  assert.equal(stockAfterReversal, 3450, "After edit + cancel reversals, Large Eggs stock must return to exactly 3,450 eggs");
  console.log("✔ Extra C: Verified Edit & Cancel reversals restore exact stock (3,450) and exact balance (Rs. 2,750)");

  // D. Damaged eggs & Customer Return (unsaleable vs saleable)
  createReturnOrDamage(
    { return_type: "damaged", category_id: largeCat.id, quantity: 10, unit: "piece", reason: "Broken in transit" },
    actor
  );
  createReturnOrDamage(
    {
      return_type: "customer_return",
      customer_id: shopId,
      category_id: largeCat.id,
      quantity: 1,
      unit: "tray",
      is_saleable: true,
      refund_amount: 750,
      reason: "Extra tray returned unopened",
    },
    actor
  );
  const stockFinal = (
    db.prepare("SELECT current_stock_eggs FROM egg_categories WHERE id = ?").get(largeCat.id) as {
      current_stock_eggs: number;
    }
  ).current_stock_eggs;
  assert.equal(stockFinal, 3470, "Stock should be 3450 - 10 damaged + 30 saleable return = 3,470 eggs");
  assert.equal(getCustomerBalance(shopId, db), 2000, "Customer balance after Rs. 750 return credit must be 2,750 - 750 = 2,000");
  console.log("✔ Extra D: Verified damaged deduction (-10) & saleable customer return (+30 eggs, -Rs. 750 balance)");

  // E. Demo seed & clean removal must NOT corrupt real data
  seedDemoData(actor);
  clearDemoData(actor);
  const stockAfterDemoClear = (
    db.prepare("SELECT current_stock_eggs FROM egg_categories WHERE id = ?").get(largeCat.id) as {
      current_stock_eggs: number;
    }
  ).current_stock_eggs;
  assert.equal(stockAfterDemoClear, 3470, "Clearing demo data must leave real stock untouched at 3,470 eggs");
  assert.equal(getCustomerBalance(shopId, db), 2000, "Clearing demo data must leave real customer balance untouched at Rs. 2,000");
  console.log("✔ Extra E: Verified demo data seed & removal preserves real business stock & balances");

  closeDb();
  if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
  console.log("\n✅ ALL 12 WORKFLOW STEPS & ACCOUNTING INVARIANTS PASSED 100%!");
}

runTests();
