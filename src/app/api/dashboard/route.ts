import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";

export const dynamic = "force-dynamic";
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

  const db = await getDb();
  const settings = await getSettings(db);
  const unitCfg = {
    trayEggs: Number(settings.default_tray_eggs),
    cartonTrays: Number(settings.default_carton_trays),
  };

  const purchaseAgg = (await db.get<{ eggs: number; amount: number; paid: number }>(
    `SELECT COALESCE(SUM(total_eggs), 0) AS eggs,
            COALESCE(SUM(final_amount), 0) AS amount,
            COALESCE(SUM(amount_paid), 0) AS paid
     FROM purchases
     WHERE status = 'active' AND purchase_date BETWEEN ? AND ?`,
    [range.start, range.end]
  )) || { eggs: 0, amount: 0, paid: 0 };

  const salesAgg = (await db.get<{
    eggs: number;
    amount: number;
    direct_received: number;
    credit_sales: number;
  }>(
    `SELECT COALESCE(SUM(total_eggs), 0) AS eggs,
            COALESCE(SUM(grand_total), 0) AS amount,
            COALESCE(SUM(amount_received), 0) AS direct_received,
            COALESCE(SUM(CASE WHEN grand_total > amount_received THEN grand_total - amount_received ELSE 0 END), 0) AS credit_sales
     FROM sales
     WHERE status = 'active' AND sale_date BETWEEN ? AND ?`,
    [range.start, range.end]
  )) || { eggs: 0, amount: 0, direct_received: 0, credit_sales: 0 };

  const cashReceivedAgg = (await db.get<{ total: number }>(
    `SELECT COALESCE(SUM(amount), 0) AS total
     FROM payments
     WHERE status = 'active' AND party_type = 'customer' AND payment_date BETWEEN ? AND ?`,
    [range.start, range.end]
  )) || { total: 0 };

  const cogsAgg = (await db.get<{ cogs: number }>(
    `SELECT COALESCE(SUM(si.total_eggs * si.unit_cost_per_egg), 0) AS cogs
     FROM sale_items si
     JOIN sales s ON s.id = si.sale_id
     WHERE s.status = 'active' AND s.sale_date BETWEEN ? AND ?`,
    [range.start, range.end]
  )) || { cogs: 0 };

  const returnsAgg = (await db.get<{
    customer_refunds: number;
    returned_saleable_cost: number;
    damaged_eggs: number;
    damaged_cost: number;
  }>(
    `SELECT COALESCE(SUM(CASE WHEN return_type = 'customer_return' THEN refund_amount ELSE 0 END), 0) AS customer_refunds,
            COALESCE(SUM(CASE WHEN return_type = 'customer_return' AND is_saleable = 1 THEN total_cost ELSE 0 END), 0) AS returned_saleable_cost,
            COALESCE(SUM(CASE WHEN return_type IN ('damaged', 'expired') THEN total_eggs ELSE 0 END), 0) AS damaged_eggs,
            COALESCE(SUM(CASE WHEN return_type IN ('damaged', 'expired') THEN total_cost ELSE 0 END), 0) AS damaged_cost
     FROM returns
     WHERE status = 'active' AND return_date BETWEEN ? AND ?`,
    [range.start, range.end]
  )) || { customer_refunds: 0, returned_saleable_cost: 0, damaged_eggs: 0, damaged_cost: 0 };

  const adjDamageAgg = (await db.get<{ eggs: number; cost: number }>(
    `SELECT COALESCE(SUM(ABS(quantity_eggs)), 0) AS eggs, COALESCE(SUM(total_cost), 0) AS cost
     FROM stock_adjustments
     WHERE adjustment_type = 'damage' AND adjustment_date BETWEEN ? AND ?`,
    [range.start, range.end]
  )) || { eggs: 0, cost: 0 };

  const expenseAgg = (await db.get<{ total: number }>(
    `SELECT COALESCE(SUM(amount), 0) AS total
     FROM expenses
     WHERE status = 'active' AND expense_date BETWEEN ? AND ?`,
    [range.start, range.end]
  )) || { total: 0 };

  const custBalRow = (await db.get<{ total: number }>(
    `SELECT COALESCE(SUM(sub.bal), 0) AS total FROM (
       SELECT customer_id, SUM(debit) - SUM(credit) AS bal
       FROM customer_ledger
       GROUP BY customer_id
       HAVING SUM(debit) - SUM(credit) > 0.005
     ) AS sub`
  )) || { total: 0 };

  const supBalRow = (await db.get<{ total: number }>(
    `SELECT COALESCE(SUM(sub.bal), 0) AS total FROM (
       SELECT supplier_id, SUM(credit) - SUM(debit) AS bal
       FROM supplier_ledger
       GROUP BY supplier_id
       HAVING SUM(credit) - SUM(debit) > 0.005
     ) AS sub`
  )) || { total: 0 };

  const categories = await db.query<{
    id: number;
    name: string;
    current_stock_eggs: number;
    low_stock_threshold_eggs: number;
    avg_cost_per_egg: number;
    tray_eggs: number;
    carton_trays: number;
  }>(
    `SELECT id, name, current_stock_eggs, low_stock_threshold_eggs, avg_cost_per_egg, tray_eggs, carton_trays
     FROM egg_categories WHERE is_active = 1 ORDER BY sort_order ASC`
  );

  let totalAvailableEggs = 0;
  let totalStockValuation = 0;
  const lowStockAlerts = [];
  for (const c of categories) {
    const stockEggs = Number(c.current_stock_eggs);
    totalAvailableEggs += stockEggs;
    totalStockValuation += Math.max(0, stockEggs) * Number(c.avg_cost_per_egg);
    if (stockEggs <= Number(c.low_stock_threshold_eggs)) {
      lowStockAlerts.push({
        id: c.id,
        name: c.name,
        current_stock_eggs: stockEggs,
        low_stock_threshold_eggs: Number(c.low_stock_threshold_eggs),
        breakdown: breakdownEggs(stockEggs, {
          trayEggs: Number(c.tray_eggs),
          cartonTrays: Number(c.carton_trays),
        }),
      });
    }
  }

  const netSalesRevenue = subMoney(Number(salesAgg.amount), Number(returnsAgg.customer_refunds));
  const netCogs = Math.max(
    0,
    subMoney(roundMoney(Number(cogsAgg.cogs)), roundMoney(Number(returnsAgg.returned_saleable_cost)))
  );
  const grossProfit = subMoney(netSalesRevenue, netCogs);
  const totalDamageCost = roundMoney(Number(returnsAgg.damaged_cost || 0) + Number(adjDamageAgg.cost || 0));
  const totalDamagedEggs = Number(returnsAgg.damaged_eggs || 0) + Number(adjDamageAgg.eggs || 0);
  const estimatedProfit = subMoney(subMoney(grossProfit, Number(expenseAgg.total)), totalDamageCost);

  const today = todayPKT();
  const chartStart = addDaysPKT(today, -13);
  const dailySalesRows = await db.query<{ dt: string; sales: number; eggs: number }>(
    `SELECT sale_date AS dt, COALESCE(SUM(grand_total), 0) AS sales, COALESCE(SUM(total_eggs), 0) AS eggs
     FROM sales WHERE status = 'active' AND sale_date BETWEEN ? AND ?
     GROUP BY sale_date`,
    [chartStart, today]
  );
  const dailyPurchaseRows = await db.query<{ dt: string; purchases: number; eggs: number }>(
    `SELECT purchase_date AS dt, COALESCE(SUM(final_amount), 0) AS purchases, COALESCE(SUM(total_eggs), 0) AS eggs
     FROM purchases WHERE status = 'active' AND purchase_date BETWEEN ? AND ?
     GROUP BY purchase_date`,
    [chartStart, today]
  );

  const salesMap = new Map(dailySalesRows.map((r) => [r.dt, r]));
  const purchaseMap = new Map(dailyPurchaseRows.map((r) => [r.dt, r]));

  const trendChart = [];
  for (let i = 13; i >= 0; i--) {
    const d = addDaysPKT(today, -i);
    const label = `${d.slice(8, 10)}-${d.slice(5, 7)}`;
    trendChart.push({
      date: d,
      label,
      sales: roundMoney(Number(salesMap.get(d)?.sales || 0)),
      purchases: roundMoney(Number(purchaseMap.get(d)?.purchases || 0)),
      soldEggs: Number(salesMap.get(d)?.eggs || 0),
    });
  }

  const monthlyRows = await db.query<{ ym: string; sales: number; eggs: number }>(
    `SELECT SUBSTR(sale_date, 1, 7) AS ym, COALESCE(SUM(grand_total), 0) AS sales, COALESCE(SUM(total_eggs), 0) AS eggs
     FROM sales WHERE status = 'active'
     GROUP BY SUBSTR(sale_date, 1, 7) ORDER BY ym DESC LIMIT 6`
  );
  const monthlyOverview = monthlyRows.reverse().map((r) => ({
    month: r.ym,
    sales: roundMoney(Number(r.sales)),
    eggs: Number(r.eggs),
  }));

  const topShops = await db.query(
    `SELECT c.id, c.shop_name, c.area, COUNT(s.id) AS invoice_count,
            COALESCE(SUM(s.grand_total), 0) AS total_sales,
            COALESCE(SUM(s.total_eggs), 0) AS total_eggs
     FROM sales s
     JOIN customers c ON c.id = s.customer_id
     WHERE s.status = 'active' AND s.sale_date BETWEEN ? AND ?
     GROUP BY c.id, c.shop_name, c.area
     ORDER BY total_sales DESC
     LIMIT 5`,
    [range.start, range.end]
  );

  const outstandingShopsRaw = await db.query<{
    id: number;
    shop_name: string;
    phone: string;
    area: string;
    credit_limit: number;
    balance: number;
  }>(
    `SELECT c.id, c.shop_name, c.phone, c.area, c.credit_limit,
            COALESCE(SUM(l.debit) - SUM(l.credit), 0) AS balance
     FROM customers c
     LEFT JOIN customer_ledger l ON l.customer_id = c.id
     WHERE c.is_active = 1
     GROUP BY c.id, c.shop_name, c.phone, c.area, c.credit_limit
     HAVING COALESCE(SUM(l.debit) - SUM(l.credit), 0) > 0.01
     ORDER BY balance DESC
     LIMIT 8`
  );
  const outstandingShops = outstandingShopsRaw.map((s) => ({ ...s, balance: roundMoney(Number(s.balance)) }));

  const recentSales = await db.query(
    `SELECT s.id, s.invoice_number, s.sale_date, s.grand_total, s.amount_received, s.payment_status, c.shop_name
     FROM sales s JOIN customers c ON c.id = s.customer_id
     WHERE s.status = 'active'
     ORDER BY s.id DESC LIMIT 6`
  );

  const recentPayments = await db.query(
    `SELECT p.id, p.receipt_number, p.payment_date, p.party_type, p.amount, p.payment_method,
            COALESCE(c.shop_name, sup.name) AS party_name
     FROM payments p
     LEFT JOIN customers c ON c.id = p.customer_id
     LEFT JOIN suppliers sup ON sup.id = p.supplier_id
     WHERE p.status = 'active'
     ORDER BY p.id DESC LIMIT 6`
  );

  const recentPurchases = await db.query(
    `SELECT p.id, p.invoice_number, p.purchase_date, p.total_eggs, p.final_amount, p.amount_paid, sup.name AS supplier_name
     FROM purchases p JOIN suppliers sup ON sup.id = p.supplier_id
     WHERE p.status = 'active'
     ORDER BY p.id DESC LIMIT 6`
  );

  return NextResponse.json({
    range,
    hasDemoData: await hasDemoData(),
    overview: {
      eggsPurchased: Number(purchaseAgg.eggs),
      purchaseAmount: roundMoney(Number(purchaseAgg.amount)),
      eggsSold: Number(salesAgg.eggs),
      salesAmount: roundMoney(Number(salesAgg.amount)),
      cashReceived: roundMoney(Number(cashReceivedAgg.total)),
      creditSales: roundMoney(Number(salesAgg.credit_sales)),
      outstandingCustomerBalances: roundMoney(Number(custBalRow.total)),
      outstandingSupplierPayables: roundMoney(Number(supBalRow.total)),
      totalExpenses: roundMoney(Number(expenseAgg.total)),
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
