import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getDateRangePKT, addDaysPKT, todayPKT } from "@/lib/pkt";
import { roundMoney, subMoney } from "@/lib/money";
import { breakdownEggs } from "@/lib/units";
import { getSettings, hasDemoData } from "@/lib/accounting";

export async function GET(req: Request) {
  const auth = await requireAuth("dashboard");
  if (auth.error) return auth.error;

  const { searchParams } = new URL(req.url);
  const preset = (searchParams.get("preset") || "today") as
    | "today"
    | "yesterday"
    | "week"
    | "month"
    | "custom";
  const customStart = searchParams.get("start") || undefined;
  const customEnd = searchParams.get("end") || undefined;
  const range = getDateRangePKT(preset, customStart, customEnd);

  const db = getDb();
  const settings = getSettings(db);
  const unitCfg = {
    trayEggs: settings.default_tray_eggs,
    cartonTrays: settings.default_carton_trays,
  };

  // Purchases in range
  const purchaseAgg = db
    .prepare(
      `SELECT COALESCE(SUM(total_eggs), 0) AS eggs, COALESCE(SUM(final_amount), 0) AS amount,
              COALESCE(SUM(amount_paid), 0) AS paid
       FROM purchases
       WHERE status = 'active' AND purchase_date BETWEEN ? AND ?`
    )
    .get(range.start, range.end) as { eggs: number; amount: number; paid: number };

  // Sales in range
  const salesAgg = db
    .prepare(
      `SELECT COALESCE(SUM(total_eggs), 0) AS eggs,
              COALESCE(SUM(grand_total), 0) AS amount,
              COALESCE(SUM(amount_received), 0) AS direct_received,
              COALESCE(SUM(CASE WHEN grand_total > amount_received THEN grand_total - amount_received ELSE 0 END), 0) AS credit_sales
       FROM sales
       WHERE status = 'active' AND sale_date BETWEEN ? AND ?`
    )
    .get(range.start, range.end) as {
    eggs: number;
    amount: number;
    direct_received: number;
    credit_sales: number;
  };

  // Total cash/payments received from customers in range (includes invoice payments + recoveries)
  const cashReceivedAgg = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM payments
       WHERE status = 'active' AND party_type = 'customer' AND payment_date BETWEEN ? AND ?`
    )
    .get(range.start, range.end) as { total: number };

  // Total COGS of active sales in range (using exact captured unit_cost_per_egg at time of sale)
  const cogsAgg = db
    .prepare(
      `SELECT COALESCE(SUM(si.total_eggs * si.unit_cost_per_egg), 0) AS cogs
       FROM sale_items si
       JOIN sales s ON s.id = si.sale_id
       WHERE s.status = 'active' AND s.sale_date BETWEEN ? AND ?`
    )
    .get(range.start, range.end) as { cogs: number };

  // Customer returns credit in range
  const returnsAgg = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN return_type = 'customer_return' THEN refund_amount ELSE 0 END), 0) AS customer_refunds,
              COALESCE(SUM(CASE WHEN return_type = 'customer_return' AND is_saleable = 1 THEN total_cost ELSE 0 END), 0) AS returned_saleable_cost,
              COALESCE(SUM(CASE WHEN return_type IN ('damaged', 'expired') THEN total_eggs ELSE 0 END), 0) AS damaged_eggs,
              COALESCE(SUM(CASE WHEN return_type IN ('damaged', 'expired') THEN total_cost ELSE 0 END), 0) AS damaged_cost
       FROM returns
       WHERE status = 'active' AND return_date BETWEEN ? AND ?`
    )
    .get(range.start, range.end) as {
    customer_refunds: number;
    returned_saleable_cost: number;
    damaged_eggs: number;
    damaged_cost: number;
  };

  // Damaged eggs recorded via stock_adjustments in range
  const adjDamageAgg = db
    .prepare(
      `SELECT COALESCE(SUM(ABS(quantity_eggs)), 0) AS eggs, COALESCE(SUM(total_cost), 0) AS cost
       FROM stock_adjustments
       WHERE adjustment_type = 'damage' AND adjustment_date BETWEEN ? AND ?`
    )
    .get(range.start, range.end) as { eggs: number; cost: number };

  // Expenses in range
  const expenseAgg = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM expenses
       WHERE status = 'active' AND expense_date BETWEEN ? AND ?`
    )
    .get(range.start, range.end) as { total: number };

  // Total outstanding customer balances (live from customer_ledger)
  const custBalRow = db
    .prepare(
      `SELECT COALESCE(SUM(bal), 0) AS total FROM (
         SELECT customer_id, SUM(debit) - SUM(credit) AS bal
         FROM customer_ledger
         GROUP BY customer_id
         HAVING bal > 0.005
       )`
    )
    .get() as { total: number };

  // Total supplier payable balances
  const supBalRow = db
    .prepare(
      `SELECT COALESCE(SUM(bal), 0) AS total FROM (
         SELECT supplier_id, SUM(credit) - SUM(debit) AS bal
         FROM supplier_ledger
         GROUP BY supplier_id
         HAVING bal > 0.005
       )`
    )
    .get() as { total: number };

  // Available stock & valuation
  const categories = db
    .prepare(
      `SELECT id, name, current_stock_eggs, low_stock_threshold_eggs, avg_cost_per_egg, tray_eggs, carton_trays
       FROM egg_categories WHERE is_active = 1 ORDER BY sort_order ASC`
    )
    .all() as Array<{
    id: number;
    name: string;
    current_stock_eggs: number;
    low_stock_threshold_eggs: number;
    avg_cost_per_egg: number;
    tray_eggs: number;
    carton_trays: number;
  }>;

  let totalAvailableEggs = 0;
  let totalStockValuation = 0;
  const lowStockAlerts = [];
  for (const c of categories) {
    totalAvailableEggs += c.current_stock_eggs;
    totalStockValuation += Math.max(0, c.current_stock_eggs) * c.avg_cost_per_egg;
    if (c.current_stock_eggs <= c.low_stock_threshold_eggs) {
      lowStockAlerts.push({
        id: c.id,
        name: c.name,
        current_stock_eggs: c.current_stock_eggs,
        low_stock_threshold_eggs: c.low_stock_threshold_eggs,
        breakdown: breakdownEggs(c.current_stock_eggs, {
          trayEggs: c.tray_eggs,
          cartonTrays: c.carton_trays,
        }),
      });
    }
  }

  const netSalesRevenue = subMoney(salesAgg.amount, returnsAgg.customer_refunds);
  const netCogs = Math.max(0, subMoney(roundMoney(cogsAgg.cogs), roundMoney(returnsAgg.returned_saleable_cost)));
  const grossProfit = subMoney(netSalesRevenue, netCogs);
  const totalDamageCost = roundMoney((returnsAgg.damaged_cost || 0) + (adjDamageAgg.cost || 0));
  const totalDamagedEggs = (returnsAgg.damaged_eggs || 0) + (adjDamageAgg.eggs || 0);
  const estimatedProfit = subMoney(subMoney(grossProfit, expenseAgg.total), totalDamageCost);

  // Chart: Last 14 days Purchase vs Sales trend
  const today = todayPKT();
  const chartStart = addDaysPKT(today, -13);
  const dailySalesRows = db
    .prepare(
      `SELECT sale_date AS dt, COALESCE(SUM(grand_total), 0) AS sales, COALESCE(SUM(total_eggs), 0) AS eggs
       FROM sales WHERE status = 'active' AND sale_date BETWEEN ? AND ?
       GROUP BY sale_date`
    )
    .all(chartStart, today) as Array<{ dt: string; sales: number; eggs: number }>;
  const dailyPurchaseRows = db
    .prepare(
      `SELECT purchase_date AS dt, COALESCE(SUM(final_amount), 0) AS purchases, COALESCE(SUM(total_eggs), 0) AS eggs
       FROM purchases WHERE status = 'active' AND purchase_date BETWEEN ? AND ?
       GROUP BY purchase_date`
    )
    .all(chartStart, today) as Array<{ dt: string; purchases: number; eggs: number }>;

  const salesMap = new Map(dailySalesRows.map((r) => [r.dt, r]));
  const purchaseMap = new Map(dailyPurchaseRows.map((r) => [r.dt, r]));

  const trendChart = [];
  for (let i = 13; i >= 0; i--) {
    const d = addDaysPKT(today, -i);
    const label = `${d.slice(8, 10)}-${d.slice(5, 7)}`;
    trendChart.push({
      date: d,
      label,
      sales: roundMoney(salesMap.get(d)?.sales || 0),
      purchases: roundMoney(purchaseMap.get(d)?.purchases || 0),
      soldEggs: salesMap.get(d)?.eggs || 0,
    });
  }

  // Monthly sales overview (last 6 months)
  const monthlyRows = db
    .prepare(
      `SELECT substr(sale_date, 1, 7) AS ym, COALESCE(SUM(grand_total), 0) AS sales, COALESCE(SUM(total_eggs), 0) AS eggs
       FROM sales WHERE status = 'active'
       GROUP BY ym ORDER BY ym DESC LIMIT 6`
    )
    .all() as Array<{ ym: string; sales: number; eggs: number }>;
  const monthlyOverview = monthlyRows.reverse().map((r) => ({
    month: r.ym,
    sales: roundMoney(r.sales),
    eggs: r.eggs,
  }));

  // Top 5 shops by sales in range
  const topShops = db
    .prepare(
      `SELECT c.id, c.shop_name, c.area, COUNT(s.id) AS invoice_count,
              COALESCE(SUM(s.grand_total), 0) AS total_sales,
              COALESCE(SUM(s.total_eggs), 0) AS total_eggs
       FROM sales s
       JOIN customers c ON c.id = s.customer_id
       WHERE s.status = 'active' AND s.sale_date BETWEEN ? AND ?
       GROUP BY c.id
       ORDER BY total_sales DESC
       LIMIT 5`
    )
    .all(range.start, range.end);

  // Shops with outstanding balances
  const outstandingShops = db
    .prepare(
      `SELECT c.id, c.shop_name, c.phone, c.area, c.credit_limit,
              ROUND(COALESCE(SUM(l.debit) - SUM(l.credit), 0), 2) AS balance
       FROM customers c
       LEFT JOIN customer_ledger l ON l.customer_id = c.id
       WHERE c.is_active = 1
       GROUP BY c.id
       HAVING balance > 0.01
       ORDER BY balance DESC
       LIMIT 8`
    )
    .all();

  // Recent sales, payments, purchases
  const recentSales = db
    .prepare(
      `SELECT s.id, s.invoice_number, s.sale_date, s.grand_total, s.amount_received, s.payment_status, c.shop_name
       FROM sales s JOIN customers c ON c.id = s.customer_id
       WHERE s.status = 'active'
       ORDER BY s.id DESC LIMIT 6`
    )
    .all();

  const recentPayments = db
    .prepare(
      `SELECT p.id, p.receipt_number, p.payment_date, p.party_type, p.amount, p.payment_method,
              COALESCE(c.shop_name, sup.name) AS party_name
       FROM payments p
       LEFT JOIN customers c ON c.id = p.customer_id
       LEFT JOIN suppliers sup ON sup.id = p.supplier_id
       WHERE p.status = 'active'
       ORDER BY p.id DESC LIMIT 6`
    )
    .all();

  const recentPurchases = db
    .prepare(
      `SELECT p.id, p.invoice_number, p.purchase_date, p.total_eggs, p.final_amount, p.amount_paid, sup.name AS supplier_name
       FROM purchases p JOIN suppliers sup ON sup.id = p.supplier_id
       WHERE p.status = 'active'
       ORDER BY p.id DESC LIMIT 6`
    )
    .all();

  return NextResponse.json({
    range,
    hasDemoData: hasDemoData(),
    overview: {
      eggsPurchased: purchaseAgg.eggs,
      purchaseAmount: roundMoney(purchaseAgg.amount),
      eggsSold: salesAgg.eggs,
      salesAmount: roundMoney(salesAgg.amount),
      cashReceived: roundMoney(cashReceivedAgg.total),
      creditSales: roundMoney(salesAgg.credit_sales),
      outstandingCustomerBalances: roundMoney(custBalRow.total),
      outstandingSupplierPayables: roundMoney(supBalRow.total),
      totalExpenses: roundMoney(expenseAgg.total),
      estimatedProfit: roundMoney(estimatedProfit),
      grossProfit: roundMoney(grossProfit),
      availableStockEggs: totalAvailableEggs,
      availableStockBreakdown: breakdownEggs(totalAvailableEggs, unitCfg),
      stockValuation: roundMoney(totalStockValuation),
      damagedEggs: totalDamagedEggs,
      damagedCost: totalDamageCost,
    },
    trendChart,
    monthlyOverview,
    topShops,
    outstandingShops,
    lowStockAlerts,
    recentSales,
    recentPayments,
    recentPurchases,
  });
}
