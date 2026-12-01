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

  const db = getDb();

  // ================= FINANCIAL REPORT (Actual Inventory COGS-based) =================
  const salesTotals = db
    .prepare(
      `SELECT COUNT(*) AS invoice_count,
              COALESCE(SUM(total_eggs), 0) AS eggs_sold,
              COALESCE(SUM(grand_total), 0) AS gross_sales,
              COALESCE(SUM(discount), 0) AS total_discounts,
              COALESCE(SUM(amount_received), 0) AS cash_on_invoices,
              COALESCE(SUM(CASE WHEN grand_total > amount_received THEN grand_total - amount_received ELSE 0 END), 0) AS credit_sales
       FROM sales WHERE status = 'active' AND sale_date BETWEEN ? AND ?`
    )
    .get(start, end) as {
    invoice_count: number;
    eggs_sold: number;
    gross_sales: number;
    total_discounts: number;
    cash_on_invoices: number;
    credit_sales: number;
  };

  const cogsRow = db
    .prepare(
      `SELECT COALESCE(SUM(si.total_eggs * si.unit_cost_per_egg), 0) AS cogs
       FROM sale_items si JOIN sales s ON s.id = si.sale_id
       WHERE s.status = 'active' AND s.sale_date BETWEEN ? AND ?`
    )
    .get(start, end) as { cogs: number };

  const returnsRow = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN return_type = 'customer_return' THEN refund_amount ELSE 0 END), 0) AS customer_refunds,
              COALESCE(SUM(CASE WHEN return_type = 'customer_return' AND is_saleable = 1 THEN total_cost ELSE 0 END), 0) AS saleable_return_cost,
              COALESCE(SUM(CASE WHEN return_type IN ('damaged', 'expired') THEN total_eggs ELSE 0 END), 0) AS damaged_eggs,
              COALESCE(SUM(CASE WHEN return_type IN ('damaged', 'expired') THEN total_cost ELSE 0 END), 0) AS damaged_cost
       FROM returns WHERE status = 'active' AND return_date BETWEEN ? AND ?`
    )
    .get(start, end) as {
    customer_refunds: number;
    saleable_return_cost: number;
    damaged_eggs: number;
    damaged_cost: number;
  };

  const adjDamageRow = db
    .prepare(
      `SELECT COALESCE(SUM(ABS(quantity_eggs)), 0) AS eggs, COALESCE(SUM(total_cost), 0) AS cost
       FROM stock_adjustments WHERE adjustment_type = 'damage' AND adjustment_date BETWEEN ? AND ?`
    )
    .get(start, end) as { eggs: number; cost: number };

  const expenseRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM expenses WHERE status = 'active' AND expense_date BETWEEN ? AND ?`
    )
    .get(start, end) as { total: number };

  const cashFlowRow = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN party_type = 'customer' THEN amount ELSE 0 END), 0) AS cash_in_customers,
        COALESCE(SUM(CASE WHEN party_type = 'supplier' THEN amount ELSE 0 END), 0) AS cash_out_suppliers
       FROM payments WHERE status = 'active' AND payment_date BETWEEN ? AND ?`
    )
    .get(start, end) as { cash_in_customers: number; cash_out_suppliers: number };

  const receivablesRow = db
    .prepare(
      `SELECT COALESCE(SUM(bal), 0) AS total FROM (
         SELECT customer_id, SUM(debit) - SUM(credit) AS bal FROM customer_ledger GROUP BY customer_id HAVING bal > 0.01
       )`
    )
    .get() as { total: number };

  const payablesRow = db
    .prepare(
      `SELECT COALESCE(SUM(bal), 0) AS total FROM (
         SELECT supplier_id, SUM(credit) - SUM(debit) AS bal FROM supplier_ledger GROUP BY supplier_id HAVING bal > 0.01
       )`
    )
    .get() as { total: number };

  const netRevenue = subMoney(salesTotals.gross_sales, returnsRow.customer_refunds);
  const cogs = Math.max(0, subMoney(roundMoney(cogsRow.cogs), roundMoney(returnsRow.saleable_return_cost)));
  const grossProfit = subMoney(netRevenue, cogs);
  const damageLoss = roundMoney(returnsRow.damaged_cost + adjDamageRow.cost);
  const netProfit = subMoney(subMoney(grossProfit, expenseRow.total), damageLoss);
  const netCashFlow = subMoney(
    cashFlowRow.cash_in_customers,
    roundMoney(cashFlowRow.cash_out_suppliers + expenseRow.total)
  );

  // ================= SALES REPORTS =================
  const dailySales = db
    .prepare(
      `SELECT sale_date AS date, COUNT(*) AS invoices, SUM(total_eggs) AS eggs,
              ROUND(SUM(grand_total), 2) AS sales,
              ROUND(SUM(amount_received), 2) AS received
       FROM sales WHERE status = 'active' AND sale_date BETWEEN ? AND ?
       GROUP BY sale_date ORDER BY sale_date ASC`
    )
    .all(start, end);

  const shopWiseSales = db
    .prepare(
      `SELECT c.id, c.shop_name, c.area, COUNT(s.id) AS invoices, SUM(s.total_eggs) AS eggs,
              ROUND(SUM(s.grand_total), 2) AS sales,
              ROUND(SUM(s.amount_received), 2) AS received
       FROM sales s JOIN customers c ON c.id = s.customer_id
       WHERE s.status = 'active' AND s.sale_date BETWEEN ? AND ?
       GROUP BY c.id ORDER BY sales DESC`
    )
    .all(start, end);

  const categoryWiseSales = db
    .prepare(
      `SELECT ec.id, ec.name AS category_name, SUM(si.total_eggs) AS eggs_sold,
              ROUND(SUM(si.line_total), 2) AS revenue,
              ROUND(SUM(si.total_eggs * si.unit_cost_per_egg), 2) AS cogs,
              ROUND(SUM(si.line_total) - SUM(si.total_eggs * si.unit_cost_per_egg), 2) AS gross_profit
       FROM sale_items si
       JOIN sales s ON s.id = si.sale_id
       JOIN egg_categories ec ON ec.id = si.category_id
       WHERE s.status = 'active' AND s.sale_date BETWEEN ? AND ?
       GROUP BY ec.id ORDER BY revenue DESC`
    )
    .all(start, end);

  // ================= PURCHASE REPORTS =================
  const supplierWisePurchases = db
    .prepare(
      `SELECT sup.id, sup.name AS supplier_name, sup.business_name,
              COUNT(p.id) AS purchase_count, SUM(p.total_eggs) AS total_eggs,
              ROUND(SUM(p.final_amount), 2) AS total_amount,
              ROUND(SUM(p.amount_paid), 2) AS amount_paid
       FROM purchases p JOIN suppliers sup ON sup.id = p.supplier_id
       WHERE p.status = 'active' AND p.purchase_date BETWEEN ? AND ?
       GROUP BY sup.id ORDER BY total_amount DESC`
    )
    .all(start, end);

  const dailyPurchases = db
    .prepare(
      `SELECT purchase_date AS date, COUNT(*) AS count, SUM(total_eggs) AS total_eggs,
              ROUND(SUM(final_amount), 2) AS total_amount,
              ROUND(CASE WHEN SUM(total_eggs) > 0 THEN (SUM(final_amount) / SUM(total_eggs)) * 30 ELSE 0 END, 2) AS avg_cost_tray
       FROM purchases WHERE status = 'active' AND purchase_date BETWEEN ? AND ?
       GROUP BY purchase_date ORDER BY purchase_date ASC`
    )
    .all(start, end);

  // ================= STOCK REPORT =================
  const stockCats = db
    .prepare("SELECT * FROM egg_categories WHERE is_active = 1 ORDER BY sort_order ASC")
    .all() as Array<{
    id: number;
    name: string;
    tray_eggs: number;
    carton_trays: number;
    current_stock_eggs: number;
    avg_cost_per_egg: number;
    low_stock_threshold_eggs: number;
  }>;

  const stockReport = stockCats.map((c) => ({
    id: c.id,
    name: c.name,
    current_stock_eggs: c.current_stock_eggs,
    breakdown: breakdownEggs(c.current_stock_eggs, { trayEggs: c.tray_eggs, cartonTrays: c.carton_trays }),
    avg_cost_per_egg: c.avg_cost_per_egg,
    avg_cost_per_tray: roundMoney(c.avg_cost_per_egg * c.tray_eggs),
    valuation: roundMoney(Math.max(0, c.current_stock_eggs) * c.avg_cost_per_egg),
    is_low_stock: c.current_stock_eggs <= c.low_stock_threshold_eggs,
  }));

  // ================= CUSTOMER RECOVERY & AGING REPORT =================
  const recoveryByMethod = db
    .prepare(
      `SELECT payment_method, COUNT(*) AS count, ROUND(SUM(amount), 2) AS total
       FROM payments
       WHERE party_type = 'customer' AND status = 'active' AND payment_date BETWEEN ? AND ?
       GROUP BY payment_method ORDER BY total DESC`
    )
    .all(start, end);

  const rawAging = db
    .prepare(
      `SELECT c.id, c.shop_name, c.phone, c.area, c.credit_limit,
              ROUND(COALESCE(SUM(l.debit) - SUM(l.credit), 0), 2) AS balance,
              (SELECT MAX(payment_date) FROM payments WHERE customer_id = c.id AND party_type = 'customer' AND status = 'active') AS last_payment_date,
              (SELECT MAX(sale_date) FROM sales WHERE customer_id = c.id AND status = 'active') AS last_sale_date
       FROM customers c
       LEFT JOIN customer_ledger l ON l.customer_id = c.id
       GROUP BY c.id
       HAVING balance > 0.01
       ORDER BY balance DESC`
    )
    .all() as Array<{
    id: number;
    shop_name: string;
    phone: string;
    area: string;
    credit_limit: number;
    balance: number;
    last_payment_date: string | null;
    last_sale_date: string | null;
  }>;

  const agingReport = rawAging.map((r) => {
    const refDate = r.last_payment_date || r.last_sale_date || today;
    const days = Math.max(0, daysBetweenPKT(refDate, today));
    const bucket = days <= 7 ? "0-7 Days" : days <= 15 ? "8-15 Days" : days <= 30 ? "16-30 Days" : "30+ Days";
    return { ...r, days_outstanding: days, bucket };
  });

  const expensesByCategory = db
    .prepare(
      `SELECT category, COUNT(*) AS count, ROUND(SUM(amount), 2) AS total
       FROM expenses WHERE status = 'active' AND expense_date BETWEEN ? AND ?
       GROUP BY category ORDER BY total DESC`
    )
    .all(start, end);

  return NextResponse.json({
    range: { start, end },
    financial: {
      grossSales: roundMoney(salesTotals.gross_sales),
      customerRefunds: roundMoney(returnsRow.customer_refunds),
      netRevenue,
      cogs,
      grossProfit,
      damageLoss,
      damagedEggs: returnsRow.damaged_eggs + adjDamageRow.eggs,
      expenses: roundMoney(expenseRow.total),
      netProfit,
      receivables: roundMoney(receivablesRow.total),
      payables: roundMoney(payablesRow.total),
      cashInCustomers: roundMoney(cashFlowRow.cash_in_customers),
      cashOutSuppliers: roundMoney(cashFlowRow.cash_out_suppliers),
      netCashFlow,
      cashSales: roundMoney(salesTotals.cash_on_invoices),
      creditSales: roundMoney(salesTotals.credit_sales),
      eggsSold: salesTotals.eggs_sold,
      invoiceCount: salesTotals.invoice_count,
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
