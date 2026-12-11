import React, { useEffect, useMemo, useState } from "react";
import { useNavigate, NavLink } from "react-router-dom";
import { StatCard, StatCardRow } from "../../components/StatCard";
import StaffSidebar from "../../components/StaffSidebar";
import { managerNav } from "../../components/StaffSidebar/configs/manager";
import { UserAuth } from "../../contex/AuthContext";
import { useNotification } from "../../contex/NotificationContext";
import StaffTopbar from "../../components/StaffTopbar";
import LoanNotificationBell from "../../components/LoanNotificationBell";
import LoanDemandForecastCard from "../../components/LoanDemandForecastCard";
import { supabase } from "../../supabaseClient";
import { useQuery } from "@tanstack/react-query";
import { Skeleton, SkeletonChart, SkeletonDonut } from "../../components/Skeleton";
import TableStateRow from "../../components/TableStateRow";
import RecentActivityCard from "../../components/RecentActivityCard";
import { getLoanTypeChipClass } from "../../utils/loanTypeColors";
import {
  LayoutDashboard,
  Users,
  Search,
  Bell,
  ClipboardCheck,
  CheckCircle,
  Wallet,
  AlertTriangle,
  History,
  BarChart3,
  Brain,
  Briefcase,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import {
  AreaChart,
  Area,
  XAxis,
  CartesianGrid,
  YAxis,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip,
} from "recharts";
import { SERIES_PRIMARY, getLoanTypeColor } from "../../lib/chartColors";

const formatCurrency = (value) => {
  const amount = Number(value || 0);
  return `₱${amount.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
};

const formatDate = (value) => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' });
};

const TrendTooltip = ({ active, payload }) => {
  const month = payload?.[0]?.payload;
  if (!active || !month) return null;

  return (
    <div className="rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-lg">
      <p className="mb-2 text-sm font-bold text-gray-900">{month.name}</p>
      <p className="text-sm font-semibold text-gray-800">
        {month.total} {month.total === 1 ? 'application' : 'applications'}
      </p>
      <div className="mt-1.5 space-y-1 text-xs text-gray-600">
        <p><span className="font-semibold text-green-700">{month.approved}</span> released / repaying</p>
        <p><span className="font-semibold text-amber-700">{month.pending}</span> awaiting approval</p>
      </div>
      <p className="mt-2 border-t border-gray-100 pt-2 text-[10px] font-semibold text-gray-400">
        Select the chart point to pin this month
      </p>
    </div>
  );
};

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";

// KPIs, charts and the pending-requests table, fetched in one parallel batch.
// Lives outside the component so TanStack Query can cache it across navigation.
const MANAGER_DASHBOARD_QUERY_KEY = ['dashboard', 'manager'];
async function fetchManagerDashboard() {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
  // 12-month window powers the chart's range controls.
  const trendStart = new Date(now.getFullYear(), now.getMonth() - 11, 1).toISOString().slice(0, 10);

  // Parallel fetch — five small queries.
  const [
    pendingResult,
    approvedMonthResult,
    activeLoansResult,
    totalLoansResult,
    loanTypesResult,
    recentTrendResult,
    delinquencyResult,
  ] = await Promise.all([
    supabase
      .from('loans')
      .select('control_number, loan_amount, application_date, loan_type_id, member:member_id(first_name, last_name), loan_types:loan_type_id(name)', { count: 'exact' })
      .eq('loan_status', 'recommended for approval')
      .order('application_date', { ascending: false })
      .limit(5),
    supabase
      .from('loans')
      .select('control_number', { count: 'exact', head: true })
      .gte('disbursal_date', monthStart)
      .in('loan_status', ['released', 'partially paid', 'fully paid']),
    supabase
      .from('loans')
      .select('control_number, loan_type_id, loan_types:loan_type_id(name)', { count: 'exact' })
      .in('loan_status', ['released', 'partially paid'])
      .limit(10000),
    supabase
      .from('loans')
      .select('control_number, loan_type_id', { count: 'exact' })
      .limit(10000),
    supabase
      .from('loan_types')
      .select('id, name'),
    supabase
      .from('loans')
      .select('application_date, loan_status')
      .gte('application_date', trendStart)
      .in('loan_status', ['released', 'partially paid', 'fully paid', 'recommended for approval'])
      .limit(10000),
    // Delinquency proxy: count active loans where any schedule is overdue.
    supabase
      .from('loan_schedules')
      .select('loan_id, schedule_status')
      .eq('schedule_status', 'overdue'),
  ]);

  // KPI 1: pending approvals
  const pendingCount = pendingResult?.count || (pendingResult?.data || []).length || 0;

  // KPI 2: approved this month
  const approvedMonth = approvedMonthResult?.count || 0;

  // KPI 3: total active loans + KPI 4 source
  const activeLoans = activeLoansResult?.data || [];
  const activeLoansCount = activeLoansResult?.count ?? activeLoans.length;
  const activeLoanIds = new Set(activeLoans.map((l) => l.control_number));
  const allLoans = totalLoansResult?.data || [];
  const totalLoansCount = totalLoansResult?.count ?? allLoans.length;

  // KPI 4: delinquency rate = unique active loans with overdue schedule / total active loans
  const overdueLoanIds = new Set(
    (delinquencyResult?.data || [])
      .map((s) => s.loan_id)
      .filter((id) => activeLoanIds.has(id))
  );
  const delinquentRate = activeLoansCount
    ? (overdueLoanIds.size / activeLoansCount) * 100
    : 0;

  const stats = {
    pendingApprovals: pendingCount,
    approvedThisMonth: approvedMonth,
    activeLoans: activeLoansCount,
    totalLoans: totalLoansCount,
    delinquentRate,
  };

  // Distribution chart — group all loans on file by loan type name
  const typeNameById = new Map(
    (loanTypesResult?.data || []).map((t) => [t.id, t.name])
  );
  const typeCounts = new Map();
  allLoans.forEach((l) => {
    const name = typeNameById.get(l.loan_type_id) || 'Other';
    typeCounts.set(name, (typeCounts.get(name) || 0) + 1);
  });
  const total = allLoans.length || 1;
  const distRows = [...typeCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count], i) => ({
      name,
      value: Math.round((count / total) * 100),
      count,
      color: getLoanTypeColor(name, i),
    }));

  // Trend chart — bucket applications by month and approval status.
  const buckets = new Map();
  for (let i = 11; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    buckets.set(key, {
      key,
      name: d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' }),
      approved: 0,
      pending: 0,
      total: 0,
    });
  }
  (recentTrendResult?.data || []).forEach((row) => {
    if (!row.application_date) return;
    const d = new Date(row.application_date);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const month = buckets.get(key);
    if (!month) return;
    const status = String(row.loan_status || '').trim().toLowerCase();
    if (status === 'recommended for approval') month.pending += 1;
    else month.approved += 1;
    month.total += 1;
  });
  const trendData = [...buckets.values()];

  // Recent requests — top 5 pending Manager review
  const recentRows = (pendingResult?.data || []).map((l) => {
    const firstName = String(l.member?.first_name || '').trim();
    const lastName = String(l.member?.last_name || '').trim();
    const name = `${firstName} ${lastName}`.trim() || 'Unknown Member';
    return {
      id: l.control_number,
      name,
      type: l.loan_types?.name || '—',
      amount: formatCurrency(l.loan_amount),
      date: formatDate(l.application_date),
      status: 'RECOMMENDED',
    };
  });
  return { stats, trendData, distributionData: distRows, recentRequests: recentRows };
}

// Credit Risk queue — a separate query so a slow scoring pass doesn't hold up
// the rest of the dashboard.
const MANAGER_CREDIT_RISK_QUERY_KEY = ['dashboard', 'manager', 'credit-risk'];
async function fetchManagerCreditRisk() {
  const res = await fetch(`${API_BASE_URL}/api/credit-risk/queue`);
  const json = await res.json();
  if (!res.ok || !json?.success) throw new Error(json?.detail || 'Credit risk queue fetch failed.');
  const data = json?.data || {};
  return {
    rows: Array.isArray(data.rows) ? data.rows : [],
    modelVersion: data.model_version || null,
  };
}

const M_Dashboard = () => {
    const navigate = useNavigate();
  const { addNotification } = useNotification();
  const [trendRange, setTrendRange] = useState(6);
  const [trendMetric, setTrendMetric] = useState('total');
  const [selectedTrendMonth, setSelectedTrendMonth] = useState(null);

  // Cached across navigation: coming back to the dashboard renders the last
  // result instantly and refreshes it in the background. `loading` is only
  // true on the very first load, when there's nothing cached to show yet.
  const { data, isPending: loading, error } = useQuery({
    queryKey: MANAGER_DASHBOARD_QUERY_KEY,
    queryFn: fetchManagerDashboard,
  });
  const {
    stats = { pendingApprovals: 0, approvedThisMonth: 0, activeLoans: 0, totalLoans: 0, delinquentRate: 0 },
    trendData = [],
    distributionData = [],
    recentRequests = [],
  } = data || {};
  const visibleTrendData = trendData.slice(-trendRange);
  const activeTrendMonth =
    visibleTrendData.find((month) => month.key === selectedTrendMonth)
    || visibleTrendData[visibleTrendData.length - 1]
    || null;
  const activeTrendMonthIndex = activeTrendMonth
    ? visibleTrendData.findIndex((month) => month.key === activeTrendMonth.key)
    : -1;
  const trendMetricConfig = {
    total: { label: 'All applications', color: SERIES_PRIMARY },
    approved: { label: 'Approved / released', color: '#15803D' },
    pending: { label: 'Pending review', color: '#B45309' },
  }[trendMetric];
  useEffect(() => {
    if (error) addNotification(error?.message || 'Unable to load dashboard metrics.', 'error');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error]);

  const { data: creditRiskData, isPending: creditRiskLoading, error: creditRiskError } = useQuery({
    queryKey: MANAGER_CREDIT_RISK_QUERY_KEY,
    queryFn: fetchManagerCreditRisk,
  });
  useEffect(() => {
    if (creditRiskError) console.warn("Credit risk queue fetch failed:", creditRiskError);
  }, [creditRiskError]);
  const creditRiskQueue = useMemo(() => creditRiskData?.rows ?? [], [creditRiskData]);
  const creditRiskModelVersion = creditRiskData?.modelVersion ?? null;

  const creditRiskSnapshot = useMemo(() => {
    const scored = creditRiskQueue.filter((r) => r.probability != null);
    // Bands come from the backend, which reads its cut-offs from the model
    // file. Never re-derive them from the probability here: the model's scores
    // are low in absolute terms (most fall between 0.05 and 0.35), so a
    // plausible-looking 0.3/0.6 split would count every application as low risk.
    const high = scored.filter((r) => r.band === "RED");
    const watch = scored.filter((r) => r.band === "AMBER");
    const low = scored.filter((r) => r.band === "GREEN");
    const topHigh = [...high]
      .sort((a, b) => (b.probability || 0) - (a.probability || 0))
      .slice(0, 3);
    return {
      total: scored.length,
      queueTotal: creditRiskQueue.length,
      high: high.length,
      watch: watch.length,
      low: low.length,
      topHigh,
      modelVersion: creditRiskModelVersion,
    };
  }, [creditRiskQueue, creditRiskModelVersion]);

  const totalActive = stats.totalLoans || 0;


  return (
    <div className="flex min-h-screen bg-gray-50">
      {/* SIDEBAR (Kept from your original code) */}
      <StaffSidebar portal="Manager" items={managerNav} />

     
      <div className="flex-1 min-w-0 flex flex-col h-screen overflow-y-auto">
        {/* HEADER (Kept mostly identical) */}
        <StaffTopbar portal="Manager" notifications={<LoanNotificationBell role="manager" />} />

        {/* PAGE CONTENT */}
        <main className="animate-page-in p-8">
          {/* TITLE */}
          <div className="flex items-center justify-between mb-6">
            <div>
              <h1 className="text-2xl font-bold text-gray-900">Dashboard</h1>
              <p className="text-sm text-gray-500 mt-0.5">
                Overview of loan approvals, portfolio health, and credit risk for your review.
              </p>
            </div>
          </div>

          {/* KPI CARDS */}
          <StatCardRow cols={4}>
            <StatCard
              label="Pending Approvals"
              value={stats.pendingApprovals}
              loading={loading}
              icon={ClipboardCheck}
              iconColor="text-orange-500"
              subtext="Loans recommended for your approval"
            />
            <StatCard
              label="Approved Loans"
              value={stats.approvedThisMonth}
              loading={loading}
              icon={CheckCircle}
              iconColor="text-green-600"
              subtext="Approveed Loans"
            />
            <StatCard
              label="Total Loans"
              value={stats.totalLoans}
              loading={loading}
              icon={Wallet}
              iconColor="text-blue-500"
            />
            <StatCard
              label="Delinquent Rate"
              value={`${stats.delinquentRate.toFixed(1)}%`}
              loading={loading}
              icon={AlertTriangle}
              iconColor="text-red-500"
              subtext="Active loans with overdue schedules"
            />
          </StatCardRow>

          {/* CHARTS SECTION */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
            
            {/* Area Chart (Takes up 2/3 width) */}
            <div className="bg-white rounded-xl p-6 shadow-sm border border-gray-100 lg:col-span-2">
              <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h3 className="text-gray-800 font-bold text-lg">Loan Approval Trends</h3>
                  <p className="mt-0.5 text-xs text-gray-500">Applications by month, split by current status · select a point for details</p>
                </div>
                <div className="flex items-center gap-1 rounded-lg border border-gray-200 bg-gray-50 p-1" role="group" aria-label="Trend time range">
                  {[3, 6, 12].map((months) => (
                    <button
                      key={months}
                      type="button"
                      aria-pressed={trendRange === months}
                      onClick={() => {
                        setTrendRange(months);
                        setSelectedTrendMonth(null);
                      }}
                      className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700 ${
                        trendRange === months
                          ? 'bg-green-700 text-white'
                          : 'text-gray-600 hover:bg-white hover:text-gray-900'
                      }`}
                    >
                      {months}M
                    </button>
                  ))}
                </div>
              </div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Application status filter">
                  {[
                    { key: 'total', label: 'All applications' },
                    { key: 'approved', label: 'Released / repaying' },
                    { key: 'pending', label: 'Awaiting approval' },
                  ].map((metric) => (
                    <button
                      key={metric.key}
                      type="button"
                      aria-pressed={trendMetric === metric.key}
                      onClick={() => setTrendMetric(metric.key)}
                      className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700 ${
                        trendMetric === metric.key
                          ? 'border-green-700 bg-green-50 text-green-800'
                          : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300 hover:text-gray-900'
                      }`}
                    >
                      {metric.label}
                    </button>
                  ))}
                </div>
                <span className="text-[11px] font-medium text-gray-500">
                  Showing {visibleTrendData.length} months
                </span>
              </div>
              <div className="h-64" style={{ cursor: 'pointer' }}>
                {loading ? <SkeletonChart /> : <ResponsiveContainer debounce={200} width="100%" height="100%" minWidth={0} minHeight={1}>
                  <AreaChart
                    data={visibleTrendData}
                    margin={{ top: 10, right: 8, left: 0, bottom: 0 }}
                    onClick={(chartState) => {
                      const month = chartState?.activePayload?.[0]?.payload;
                      if (month) setSelectedTrendMonth(month.key);
                    }}
                  >
                    <defs>
                      <linearGradient id="managerTrendFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={trendMetricConfig.color} stopOpacity={0.18}/>
                        <stop offset="95%" stopColor={trendMetricConfig.color} stopOpacity={0.01}/>
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f0f0f0" />
                    <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: "#6b7280", fontSize: 11, fontWeight: 600 }} dy={10} />
                    <YAxis
                      allowDecimals={false}
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: "#6b7280", fontSize: 10 }}
                      width={30}
                    />
                    <Tooltip content={<TrendTooltip />} />
                    <Area
                      type="monotone"
                      dataKey={trendMetric}
                      name={trendMetricConfig.label}
                      stroke={trendMetricConfig.color}
                      strokeWidth={3}
                      fill="url(#managerTrendFill)"
                      activeDot={{ r: 6, strokeWidth: 2, stroke: '#ffffff', fill: trendMetricConfig.color }}
                      dot={{ r: 3, strokeWidth: 0, fill: trendMetricConfig.color }}
                      isAnimationActive={!loading}
                      animationDuration={450}
                    />
                  </AreaChart>
                </ResponsiveContainer>}
              </div>
              {activeTrendMonth && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3">
                  <div className="flex items-center gap-2" aria-live="polite">
                    <button
                      type="button"
                      aria-label="Select previous month"
                      disabled={activeTrendMonthIndex <= 0}
                      onClick={() => setSelectedTrendMonth(visibleTrendData[activeTrendMonthIndex - 1]?.key || null)}
                      className="rounded-md p-1 text-gray-600 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700"
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <p className="text-sm text-gray-700">
                      <span className="font-semibold text-gray-900">{activeTrendMonth.name}:</span>{' '}
                      {activeTrendMonth.total} {activeTrendMonth.total === 1 ? 'application' : 'applications'}
                      <span className="mx-2 text-gray-300">·</span>
                      <span className="text-green-800">{activeTrendMonth.approved} released / repaying</span>
                      <span className="mx-2 text-gray-300">·</span>
                      <span className="text-amber-800">{activeTrendMonth.pending} awaiting approval</span>
                    </p>
                    <button
                      type="button"
                      aria-label="Select next month"
                      disabled={activeTrendMonthIndex < 0 || activeTrendMonthIndex >= visibleTrendData.length - 1}
                      onClick={() => setSelectedTrendMonth(visibleTrendData[activeTrendMonthIndex + 1]?.key || null)}
                      className="rounded-md p-1 text-gray-600 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700"
                    >
                      <ChevronRight size={16} />
                    </button>
                  </div>
                  {selectedTrendMonth && selectedTrendMonth === activeTrendMonth.key && (
                    <button
                      type="button"
                      onClick={() => setSelectedTrendMonth(null)}
                      className="text-xs font-semibold text-gray-500 underline underline-offset-2 hover:text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700"
                    >
                      Clear selection
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Donut Chart (Takes up 1/3 width) */}
            <div className="bg-white rounded-xl p-6 shadow-sm border border-gray-100">
              <h3 className="text-gray-800 font-bold text-lg mb-4">Loan Distribution</h3>
              <div className="relative h-48 flex justify-center items-center">
                {loading ? <SkeletonDonut /> : <><ResponsiveContainer debounce={200} width="100%" height="100%" minWidth={0} minHeight={1}>
                  <PieChart>
                    <Pie
                      data={distributionData}
                      cx="50%"
                      cy="50%"
                      innerRadius={60}
                      outerRadius={80}
                      paddingAngle={0}
                      dataKey="value"
                      stroke="none"
                    >
                      {distributionData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
                {/* Center Text inside Donut */}
                <div className="absolute flex flex-col items-center justify-center">
                  <span className="text-2xl font-bold text-gray-800">{totalActive}</span>
                  <span className="text-[10px] text-gray-400 font-bold tracking-widest">TOTAL</span>
                </div></>}
              </div>

              {/* Custom Legend */}
              <div className="mt-4 flex flex-col gap-2">
                {loading ? (
                  [0, 1, 2].map((i) => <Skeleton key={i} className="h-4 w-full" />)
                ) : distributionData.length === 0 ? (
                  <p className="text-xs text-gray-400 italic text-center py-2">No active loans yet</p>
                ) : (
                  distributionData.map((item, index) => (
                    <div key={index} className="flex justify-between items-center text-sm">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: item.color }}></span>
                        <span className="text-gray-600">{item.name}</span>
                      </div>
                      <span className="font-bold text-gray-800">{item.value}%</span>
                    </div>
                  ))
                )}
              </div>
            </div>

          </div>

          {/* Credit Risk Snapshot — clickable, routes to /manager-credit-risk */}
          <button
            type="button"
            onClick={() => navigate("/manager-credit-risk")}
            className="w-full text-left bg-white rounded-xl p-6 shadow-sm border border-gray-100 hover:shadow-md hover:border-indigo-200 transition mb-6 group"
          >
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div className="flex items-start gap-3">
                <div className={`p-2.5 rounded-lg ${creditRiskSnapshot.high > 0 ? "bg-red-50 text-red-600" : "bg-indigo-50 text-indigo-600"}`}>
                  <Brain size={20} />
                </div>
                <div>
                  <h3 className="text-gray-800 font-bold text-lg flex items-center gap-2">
                    Credit Risk Snapshot
                    <ChevronRight size={18} className="text-gray-400 group-hover:text-indigo-500 group-hover:translate-x-0.5 transition" />
                  </h3>
                  <p className="text-gray-500 text-xs mt-0.5">
                    Model-scored loan applicants awaiting your decision · click for queue
                  </p>
                  <p className="text-xs text-indigo-700 mt-0.5">
                    Model: {creditRiskSnapshot.modelVersion || "not identified"}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-6">
                <div>
                  <p className="text-xs text-gray-500 font-medium">High Risk</p>
                  {creditRiskLoading ? <Skeleton className="h-8 w-10 mt-0.5" /> : <p className={`text-2xl font-bold ${creditRiskSnapshot.high > 0 ? "text-red-600" : "text-gray-400"}`}>
                    {creditRiskSnapshot.high}
                  </p>}
                </div>
                <div>
                  <p className="text-xs text-gray-500 font-medium">Medium Risk</p>
                  {creditRiskLoading ? <Skeleton className="h-8 w-10 mt-0.5" /> : <p className={`text-2xl font-bold ${creditRiskSnapshot.watch > 0 ? "text-amber-600" : "text-gray-400"}`}>
                    {creditRiskSnapshot.watch}
                  </p>}
                </div>
                <div>
                  <p className="text-xs text-gray-500 font-medium">Low</p>
                  {creditRiskLoading ? <Skeleton className="h-8 w-10 mt-0.5" /> : <p className={`text-2xl font-bold ${creditRiskSnapshot.low > 0 ? "text-emerald-600" : "text-gray-400"}`}>
                    {creditRiskSnapshot.low}
                  </p>}
                </div>
              </div>
            </div>

            {creditRiskSnapshot.topHigh.length > 0 && (
              <div className="mt-5 pt-4 border-t border-gray-100">
                <p className="text-xs text-gray-500 font-semibold uppercase tracking-wider mb-3">
                  Top high-risk applicants
                </p>
                <ul className="space-y-2">
                  {creditRiskSnapshot.topHigh.map((r) => (
                    <li key={r.loan_id} className="flex items-center justify-between text-sm">
                      <div className="flex items-center gap-3">
                        <span className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />
                        <span className="font-semibold text-gray-800">{r.member_name || "—"}</span>
                        <span className="text-xs text-gray-400">{r.loan_type || ""}</span>
                      </div>
                      <div className="flex items-center gap-4">
                        <span className="text-xs text-gray-500">{formatCurrency(r.loan_amount)}</span>
                        <span className="text-xs font-bold text-red-600">{(r.probability * 100).toFixed(0)}%</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {!creditRiskLoading && creditRiskSnapshot.queueTotal === 0 && (
              <p className="mt-4 text-sm text-gray-500 font-medium">
                No applicants currently awaiting your decision.
              </p>
            )}
            {!creditRiskLoading && creditRiskSnapshot.queueTotal > 0 && creditRiskSnapshot.high === 0 && (
              <p className="mt-4 text-sm text-emerald-700 font-medium">
                No high-risk applicants in the queue. {creditRiskSnapshot.queueTotal} to review.
              </p>
            )}
          </button>

          {/* RECENT REQUESTS TABLE */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="p-6 flex justify-between items-center border-b border-gray-100">
              <h3 className="text-gray-800 font-bold text-lg">Pending Approval Requests</h3>
              <button
                onClick={() => navigate('/loan-approval')}
                className="text-green-700 text-sm font-bold hover:underline"
              >
                View All
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-primary-deep text-[10px] uppercase tracking-wider text-white font-extrabold">
                    <th className="p-5 font-bold">MEMBER NAME</th>
                    <th className="p-5 font-bold">LOAN TYPE</th>
                    <th className="p-5 font-bold">AMOUNT</th>
                    <th className="p-5 font-bold">APPLIED</th>
                    <th className="p-5 font-bold">STATUS</th>
                    <th className="p-5 font-bold">ACTION</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <TableStateRow colSpan={6} variant="loading" label="Loading..." />
                  ) : recentRequests.length === 0 ? (
                    <TableStateRow
                      colSpan={6}
                      variant="empty"
                      icon={ClipboardCheck}
                      label="No loans waiting for your review. Nice work."
                    />
                  ) : (
                    recentRequests.map((req) => (
                      <tr
                        key={req.id}
                        onClick={() => navigate(`/loan-approval/${encodeURIComponent(req.id)}`)}
                        className="border-b border-gray-100 hover:bg-gray-50/50 transition-colors cursor-pointer"
                      >
                        <td className="p-5 font-bold text-gray-800">{req.name}</td>
                        <td className="p-5">
                          <span className={`badge-animated ${getLoanTypeChipClass(req.type)}`}>
                            {req.type}
                          </span>
                        </td>
                        <td className="p-5 font-bold text-gray-800">{req.amount}</td>
                        <td className="p-5 text-gray-500">{req.date}</td>
                        <td className="p-5">
                          <span className="status-badge bg-amber-50 text-amber-700 ring-amber-200">
                            {req.status}
                            {req.status}
                          </span>
                        </td>
                        <td className="p-5">
                          <button
                            onClick={(e) => { e.stopPropagation(); navigate(`/loan-approval/${encodeURIComponent(req.id)}`); }}
                            className="text-green-700 font-bold hover:text-green-800 transition-colors"
                          >
                            Review
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
};

export default M_Dashboard;