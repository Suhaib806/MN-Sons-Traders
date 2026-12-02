import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { todayPKT, daysBetweenPKT } from "@/lib/pkt";
import { roundMoney, subMoney } from "@/lib/money";
import { breakdownEggs } from "@/lib/units";

export async function GET(req: Request) {
  const auth = await requireAuth("reports");
  if (auth.error) return auth.error;

  const { searchParams } = new URL(req.url);
  const today = todayPKT();
  const start = searchParams.get("start") || `${today.slice(0, 7)}-01`;
  const end = searchParams.get("end") || today;

  const db = await getDb();

  const salesTotals = (await db.get<{
    invoice_count: number;
    eggs_sold: number;
    gross_sales: number;
    total_discounts: number;
    cash_on_invoices: number;
    credit_sales: number;
  }>(
    `SELECT COUNT(*) AS invoice_count,
            COALESCE(SUM(total_eggs), 0) AS eggs_sold,
            COALESCE(SUM(grand_total), 0) AS gross_sales,
            COALESCE(SUM(discount), 0) AS total_discounts,
            COALESCE(SUM(amount_received), 0) AS cash_on_invoices,
            COALESCE(SUM(CASE WHEN grand_total > amount_received THEN grand_total - amount_received ELSE 0 END), 0) AS credit_sales
     FROM sales WHERE status = 'active' AND sale_date BETWEEN ? AND ?`,
    [start, end]
  )) || { invoice_count: 0, eggs_sold: 0, gross_sales: 0, total_discounts: 0, cash_on_invoices: 0, credit_sales: 0 };

  const cogsRow = (await db.get<{ cogs: number }>(
    `SELECT COALESCE(SUM(si.total_eggs * si.unit_cost_per_egg), 0) AS cogs
     FROM sale_items si JOIN sales s ON s.id = si.sale_id
     WHERE s.status = 'active' AND s.sale_date BETWEEN ? AND ?`,
    [start, end]
  )) || { cogs: 0 };

  const returnsRow = (await db.get<{
    customer_refunds: number;
    saleable_return_cost: number;
    damaged_eggs: number;
    damaged_cost: number;
  }>(
    `SELECT COALESCE(SUM(CASE WHEN return_type = 'customer_return' THEN refund_amount ELSE 0 END), 0) AS customer_refunds,
            COALESCE(SUM(CASE WHEN return_type = 'customer_return' AND is_saleable = 1 THEN total_cost ELSE 0 END), 0) AS saleable_return_cost,
            COALESCE(SUM(CASE WHEN return_type IN ('damaged', 'expired') THEN total_eggs ELSE 0 END), 0) AS damaged_eggs,
            COALESCE(SUM(CASE WHEN return_type IN ('damaged', 'expired') THEN total_cost ELSE 0 END), 0) AS damaged_cost
     FROM returns WHERE status = 'active' AND return_date BETWEEN ? AND ?`,
    [start, end]
  )) || { customer_refunds: 0, saleable_return_cost: 0, damaged_eggs: 0, damaged_cost: 0 };

  const adjDamageRow = (await db.get<{ eggs: number; cost: number }>(
    `SELECT COALESCE(SUM(ABS(quantity_eggs)), 0) AS eggs, COALESCE(SUM(total_cost), 0) AS cost
     FROM stock_adjustments WHERE adjustment_type = 'damage' AND adjustment_date BETWEEN ? AND ?`,
    [start, end]
  )) || { eggs: 0, cost: 0 };

  const expenseRow = (await db.get<{ total: number }>(
    `SELECT COALESCE(SUM(amount), 0) AS total
     FROM expenses WHERE status = 'active' AND expense_date BETWEEN ? AND ?`,
    [start, end]
  )) || { total: 0 };

  const cashFlowRow = (await db.get<{ cash_in_customers: number; cash_out_suppliers: number }>(
    `SELECT
      COALESCE(SUM(CASE WHEN party_type = 'customer' THEN amount ELSE 0 END), 0) AS cash_in_customers,
      COALESCE(SUM(CASE WHEN party_type = 'supplier' THEN amount ELSE 0 END), 0) AS cash_out_suppliers
     FROM payments WHERE status = 'active' AND payment_date BETWEEN ? AND ?`,
    [start, end]
  )) || { cash_in_customers: 0, cash_out_suppliers: 0 };

  const receivablesRow = (await db.get<{ total: number }>(
    `SELECT COALESCE(SUM(sub.bal), 0) AS total FROM (
       SELECT customer_id, SUM(debit) - SUM(credit) AS bal
       FROM customer_ledger
       GROUP BY customer_id
       HAVING SUM(debit) - SUM(credit) > 0.01
     ) AS sub`
  )) || { total: 0 };

  const payablesRow = (await db.get<{ total: number }>(
    `SELECT COALESCE(SUM(sub.bal), 0) AS total FROM (
       SELECT supplier_id, SUM(credit) - SUM(debit) AS bal
       FROM supplier_ledger
       GROUP BY supplier_id
       HAVING SUM(credit) - SUM(debit) > 0.01
     ) AS sub`
  )) || { total: 0 };

  const netRevenue = subMoney(Number(salesTotals.gross_sales), Number(returnsRow.customer_refunds));
  const cogs = Math.max(
    0,
    subMoney(roundMoney(Number(cogsRow.cogs)), roundMoney(Number(returnsRow.saleable_return_cost)))
  );
  const grossProfit = subMoney(netRevenue, cogs);
  const damageLoss = roundMoney(Number(returnsRow.damaged_cost) + Number(adjDamageRow.cost));
  const netProfit = subMoney(subMoney(grossProfit, Number(expenseRow.total)), damageLoss);
  const netCashFlow = subMoney(
    Number(cashFlowRow.cash_in_customers),
    roundMoney(Number(cashFlowRow.cash_out_suppliers) + Number(expenseRow.total))
  );

  const dailySalesRaw = await db.query<{ date: string; invoices: number; eggs: number; sales: number; received: number }>(
    `SELECT sale_date AS date, COUNT(*) AS invoices, COALESCE(SUM(total_eggs), 0) AS eggs,
            COALESCE(SUM(grand_total), 0) AS sales,
            COALESCE(SUM(amount_received), 0) AS received
     FROM sales WHERE status = 'active' AND sale_date BETWEEN ? AND ?
     GROUP BY sale_date ORDER BY sale_date ASC`,
    [start, end]
  );
  const dailySales = dailySalesRaw.map((r) => ({
    ...r,
    sales: roundMoney(Number(r.sales)),
    received: roundMoney(Number(r.received)),
  }));

  const shopWiseRaw = await db.query<{
    id: number;
    shop_name: string;
    area: string;
    invoices: number;
    eggs: number;
    sales: number;
    received: number;
  }>(
    `SELECT c.id, c.shop_name, c.area, COUNT(s.id) AS invoices, COALESCE(SUM(s.total_eggs), 0) AS eggs,
            COALESCE(SUM(s.grand_total), 0) AS sales,
            COALESCE(SUM(s.amount_received), 0) AS received
     FROM sales s JOIN customers c ON c.id = s.customer_id
     WHERE s.status = 'active' AND s.sale_date BETWEEN ? AND ?
     GROUP BY c.id, c.shop_name, c.area ORDER BY sales DESC`,
    [start, end]
  );
  const shopWiseSales = shopWiseRaw.map((r) => ({
    ...r,
    sales: roundMoney(Number(r.sales)),
    received: roundMoney(Number(r.received)),
  }));

  const categoryWiseRaw = await db.query<{
    id: number;
    category_name: string;
    eggs_sold: number;
    revenue: number;
    cogs: number;
  }>(
    `SELECT ec.id, ec.name AS category_name, COALESCE(SUM(si.total_eggs), 0) AS eggs_sold,
            COALESCE(SUM(si.line_total), 0) AS revenue,
            COALESCE(SUM(si.total_eggs * si.unit_cost_per_egg), 0) AS cogs
     FROM sale_items si
     JOIN sales s ON s.id = si.sale_id
     JOIN egg_categories ec ON ec.id = si.category_id
     WHERE s.status = 'active' AND s.sale_date BETWEEN ? AND ?
     GROUP BY ec.id, ec.name ORDER BY revenue DESC`,
    [start, end]
  );
  const categoryWiseSales = categoryWiseRaw.map((r) => {
    const rev = roundMoney(Number(r.revenue));
    const c = roundMoney(Number(r.cogs));
    return {
      ...r,
      revenue: rev,
      cogs: c,
      gross_profit: subMoney(rev, c),
    };
  });

  const supplierWiseRaw = await db.query<{
    id: number;
    supplier_name: string;
    business_name: string;
    purchase_count: number;
    total_eggs: number;
    total_amount: number;
    amount_paid: number;
  }>(
    `SELECT sup.id, sup.name AS supplier_name, sup.business_name,
            COUNT(p.id) AS purchase_count, COALESCE(SUM(p.total_eggs), 0) AS total_eggs,
            COALESCE(SUM(p.final_amount), 0) AS total_amount,
            COALESCE(SUM(p.amount_paid), 0) AS amount_paid
     FROM purchases p JOIN suppliers sup ON sup.id = p.supplier_id
     WHERE p.status = 'active' AND p.purchase_date BETWEEN ? AND ?
     GROUP BY sup.id, sup.name, sup.business_name ORDER BY total_amount DESC`,
    [start, end]
  );
  const supplierWisePurchases = supplierWiseRaw.map((r) => ({
    ...r,
    total_amount: roundMoney(Number(r.total_amount)),
    amount_paid: roundMoney(Number(r.amount_paid)),
  }));

  const dailyPurchasesRaw = await db.query<{
    date: string;
    count: number;
    total_eggs: number;
    total_amount: number;
  }>(
    `SELECT purchase_date AS date, COUNT(*) AS count, COALESCE(SUM(total_eggs), 0) AS total_eggs,
            COALESCE(SUM(final_amount), 0) AS total_amount
     FROM purchases WHERE status = 'active' AND purchase_date BETWEEN ? AND ?
     GROUP BY purchase_date ORDER BY purchase_date ASC`,
    [start, end]
  );
  const dailyPurchases = dailyPurchasesRaw.map((r) => {
    const eggs = Number(r.total_eggs);
    const amt = roundMoney(Number(r.total_amount));
    return {
      ...r,
      total_eggs: eggs,
      total_amount: amt,
      avg_cost_tray: eggs > 0 ? roundMoney((amt / eggs) * 30) : 0,
    };
  });

  const stockCats = await db.query<{
    id: number;
    name: string;
    tray_eggs: number;
    carton_trays: number;
    current_stock_eggs: number;
    avg_cost_per_egg: number;
    low_stock_threshold_eggs: number;
  }>("SELECT * FROM egg_categories WHERE is_active = 1 ORDER BY sort_order ASC");

  const stockReport = stockCats.map((c) => {
    const stockEggs = Number(c.current_stock_eggs);
    const trayEggs = Number(c.tray_eggs);
    const avgCost = Number(c.avg_cost_per_egg);
    return {
      id: c.id,
      name: c.name,
      current_stock_eggs: stockEggs,
      breakdown: breakdownEggs(stockEggs, { trayEggs, cartonTrays: Number(c.carton_trays) }),
      avg_cost_per_egg: avgCost,
      avg_cost_per_tray: roundMoney(avgCost * trayEggs),
      valuation: roundMoney(Math.max(0, stockEggs) * avgCost),
      is_low_stock: stockEggs <= Number(c.low_stock_threshold_eggs),
    };
  });

  const recoveryByMethodRaw = await db.query<{ payment_method: string; count: number; total: number }>(
    `SELECT payment_method, COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total
     FROM payments
     WHERE party_type = 'customer' AND status = 'active' AND payment_date BETWEEN ? AND ?
     GROUP BY payment_method ORDER BY total DESC`,
    [start, end]
  );
  const recoveryByMethod = recoveryByMethodRaw.map((r) => ({
    ...r,
    total: roundMoney(Number(r.total)),
  }));

  const rawAging = await db.query<{
    id: number;
    shop_name: string;
    phone: string;
    area: string;
    credit_limit: number;
    balance: number;
    last_payment_date: string | null;
    last_sale_date: string | null;
  }>(
    `SELECT c.id, c.shop_name, c.phone, c.area, c.credit_limit,
            COALESCE(SUM(l.debit) - SUM(l.credit), 0) AS balance,
            (SELECT MAX(payment_date) FROM payments WHERE customer_id = c.id AND party_type = 'customer' AND status = 'active') AS last_payment_date,
            (SELECT MAX(sale_date) FROM sales WHERE customer_id = c.id AND status = 'active') AS last_sale_date
     FROM customers c
     LEFT JOIN customer_ledger l ON l.customer_id = c.id
     GROUP BY c.id, c.shop_name, c.phone, c.area, c.credit_limit
     HAVING COALESCE(SUM(l.debit) - SUM(l.credit), 0) > 0.01
     ORDER BY balance DESC`
  );

  const agingReport = rawAging.map((r) => {
    const refDate = r.last_payment_date || r.last_sale_date || today;
    const days = Math.max(0, daysBetweenPKT(refDate, today));
    const bucket = days <= 7 ? "0-7 Days" : days <= 15 ? "8-15 Days" : days <= 30 ? "16-30 Days" : "30+ Days";
    return { ...r, balance: roundMoney(Number(r.balance)), days_outstanding: days, bucket };
  });

  const expensesByCategoryRaw = await db.query<{ category: string; count: number; total: number }>(
    `SELECT category, COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total
     FROM expenses WHERE status = 'active' AND expense_date BETWEEN ? AND ?
     GROUP BY category ORDER BY total DESC`,
    [start, end]
  );
  const expensesByCategory = expensesByCategoryRaw.map((r) => ({
    ...r,
    total: roundMoney(Number(r.total)),
  }));

  return NextResponse.json({
    range: { start, end },
    financial: {
      grossSales: roundMoney(Number(salesTotals.gross_sales)),
      customerRefunds: roundMoney(Number(returnsRow.customer_refunds)),
      netRevenue,
      cogs,
      grossProfit,
      damageLoss,
      damagedEggs: Number(returnsRow.damaged_eggs) + Number(adjDamageRow.eggs),
      expenses: roundMoney(Number(expenseRow.total)),
      netProfit,
      receivables: roundMoney(Number(receivablesRow.total)),
      payables: roundMoney(Number(payablesRow.total)),
      cashInCustomers: roundMoney(Number(cashFlowRow.cash_in_customers)),
      cashOutSuppliers: roundMoney(Number(cashFlowRow.cash_out_suppliers)),
      netCashFlow,
      cashSales: roundMoney(Number(salesTotals.cash_on_invoices)),
      creditSales: roundMoney(Number(salesTotals.credit_sales)),
      eggsSold: Number(salesTotals.eggs_sold),
      invoiceCount: Number(salesTotals.invoice_count),
    },
    dailySales,
    shopWiseSales,
    categoryWiseSales,
    supplierWisePurchases,
    dailyPurchases,
    stockReport,
    recoveryByMethod,
    agingReport,
    expensesByCategory,
  });
}
