import React, { useEffect, useMemo, useState } from "react";
import {
  X,
  Calculator,
  RefreshCw,
  AlertTriangle,
  ChevronDown,
  TrendingUp,
  Wallet,
  Calendar,
  Info,
  CheckCircle2,
} from "lucide-react";
import { supabase } from "../../supabaseClient";
import { resolveAccountFromSessionUser } from "../../utils/sessionIdentity";
import { formatWithCommas, stripCommas } from "../../utils/numberFormat";
import { fetchLoanPrefill } from "../../LOANFORMS/loanSubmission";
import { useMigsLabel } from "../../hooks/useMigsLabel";

/*
  LoanCalculatorModal
  -------------------
  Add-on interest formula (per TTMPC policy):
      monthly_amortization = (principal / term) + (principal * configured_monthly_rate)
      total_interest       = principal * configured_monthly_rate * term
      total_repayment      = principal + total_interest

  Renewal mode:
      net_proceeds = new_loan_amount - remaining_balance
      Read-only — no DB writes, no draft application.
*/

const TERM_MIN = 1;
const TERM_MAX = 60;
const EMERGENCY_MAX_AMOUNT = 20000;
const EMERGENCY_SERVICE_FEE = 100;
const EMERGENCY_CBU_RATE = 0.02;

const BONUS_SERVICE_FEE = 100;

const LOAN_TYPES = [
  { code: "CONSOLIDATED", label: "Consolidated Loan", available: true, min: 10000, max: 470000 },
  { code: "EMERGENCY", label: "Emergency Loan", available: true, min: 1000, max: EMERGENCY_MAX_AMOUNT },
  { code: "BONUS", label: "Bonus Loan", available: true, min: 1000, max: 999999 },
];

const CONFIRMED_PAYMENT_STATUSES = new Set([
  "validated", "confirmed", "bookkeeper_confirmed", "approved",
]);

// Builds the full diminishing-interest schedule for an emergency loan.
// Returns an array of { month, principal, interest, total, balance } rows.
function computeEmergencySchedule(principal, term, monthlyRate) {
  const rows = [];
  const monthlyPrincipal = principal / term;
  let balance = principal;
  for (let m = 1; m <= term; m++) {
    const interest = balance * monthlyRate;
    const total = monthlyPrincipal + interest;
    balance = Math.max(0, balance - monthlyPrincipal);
    rows.push({ month: m, principal: monthlyPrincipal, interest, total, balance });
  }
  return rows;
}

// Builds a month-by-month interest accrual table for a bonus loan.
// Principal is held constant (single-shot repayment); interest accrues
// each month on the full balance until the target bonus month.
// Returns rows of { month, interestCharge, cumulativeInterest, totalDue }.
function computeBonusSchedule(principal, months, monthlyRate) {
  const rows = [];
  let cumulative = 0;
  for (let m = 1; m <= months; m++) {
    const interestCharge = principal * monthlyRate;
    cumulative += interestCharge;
    rows.push({ month: m, interestCharge, cumulativeInterest: cumulative, totalDue: principal + cumulative });
  }
  return rows;
}

// Bonus loans are repaid in one shot at the May (mid-year) or November
// (year-end) bonus release. Month-count from today to the next such month,
// counted strictly forward — in May itself the next May is 12 months away.
const BONUS_CYCLES = [
  { code: "MAY", label: "Mid-year (May)", month: 5 },
  { code: "NOV", label: "Year-end (Nov)", month: 11 },
];

function monthsUntilMonth(targetMonth, now = new Date()) {
  const diff = (targetMonth - (now.getMonth() + 1) + 12) % 12;
  return diff === 0 ? 12 : diff;
}

function nearestBonusCycleMonths(now = new Date()) {
  return Math.min(...BONUS_CYCLES.map((c) => monthsUntilMonth(c.month, now)));
}

const CONSOLIDATED_AMOUNT_QUICK_PICKS = [50000, 100000, 150000, 200000, 300000];
const EMERGENCY_AMOUNT_QUICK_PICKS = [5000, 10000, 15000, 20000];
const BONUS_AMOUNT_QUICK_PICKS = [5000, 10000, 20000, 30000, 50000];

const formatPHP = (value) => {
  const numeric = Number(value || 0);
  if (!Number.isFinite(numeric)) return "₱0.00";
  return numeric.toLocaleString("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

const formatPHPCompact = (value) => {
  const n = Number(value || 0);
  if (n >= 1000000) return `₱${(n / 1000000).toFixed(2)}M`;
  if (n >= 1000) return `₱${(n / 1000).toFixed(0)}K`;
  return formatPHP(n);
};

const formatMonthlyRate = (ratePercent) =>
  `${Number(ratePercent).toLocaleString("en-PH", { maximumFractionDigits: 2 })}%/mo`;

export default function LoanCalculatorModal({ open, onClose }) {
  const [loanType, setLoanType] = useState("CONSOLIDATED");
  const [loanAmount, setLoanAmount] = useState(100000);
  const [isCustomAmount, setIsCustomAmount] = useState(false);
  const [term, setTerm] = useState(24);
  const [showFormula, setShowFormula] = useState(false);

  const [activeLoan, setActiveLoan] = useState(null);
  const [activeLoanLoading, setActiveLoanLoading] = useState(false);
  const [activeLoanError, setActiveLoanError] = useState("");
  const [renewalEnabled, setRenewalEnabled] = useState(false);

  const [interestRatePercent, setInterestRatePercent] = useState(null);
  const [interestRateLoading, setInterestRateLoading] = useState(false);
  const [interestRateError, setInterestRateError] = useState("");

  // Personalized eligibility ceiling — the same source data and formula the
  // real application forms use (share capital × MIGS multiplier). The
  // calculator flags amounts above it without restricting the simulation.
  const [memberId, setMemberId] = useState(null);
  const [shareCapital, setShareCapital] = useState(null);
  const { data: migsLabel } = useMigsLabel(memberId);

  // When switching loan types, reset amount and term to sensible defaults.
  const handleLoanTypeChange = (newType) => {
    setLoanType(newType);
    setInterestRatePercent(null);
    setInterestRateLoading(true);
    setInterestRateError("");
    setIsCustomAmount(false);
    setShowFormula(false);
    setRenewalEnabled(false);
    if (newType === "EMERGENCY") {
      setLoanAmount(10000);
      setTerm(12);
    } else if (newType === "BONUS") {
      setLoanAmount(10000);
      setTerm(nearestBonusCycleMonths());
    } else {
      setLoanAmount(100000);
      setTerm(24);
    }
  };

  useEffect(() => {
    if (!open) {
      setLoanType("CONSOLIDATED");
      setLoanAmount(100000);
      setIsCustomAmount(false);
      setTerm(24);
      setRenewalEnabled(false);
      setActiveLoanError("");
      setShowFormula(false);
      setMemberId(null);
      setShareCapital(null);
      setInterestRatePercent(null);
      setInterestRateLoading(false);
      setInterestRateError("");
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const loadInterestRate = async () => {
      setInterestRateLoading(true);
      setInterestRateError("");
      setInterestRatePercent(null);

      try {
        const { data, error } = await supabase
          .from("loan_types")
          .select("interest_rate")
          .eq("code", loanType)
          .maybeSingle();

        if (error) throw error;
        const rate = Number(data?.interest_rate);
        if (!Number.isFinite(rate) || rate <= 0) {
          throw new Error(`No valid interest rate is configured for ${loanType} in Loan Policies.`);
        }
        if (!cancelled) setInterestRatePercent(rate);
      } catch (error) {
        if (!cancelled) {
          setInterestRateError(error.message || `Unable to load the ${loanType} interest rate.`);
        }
      } finally {
        if (!cancelled) setInterestRateLoading(false);
      }
    };

    loadInterestRate();
    return () => { cancelled = true; };
  }, [open, loanType]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    (async () => {
      try {
        const { profile } = await fetchLoanPrefill();
        if (cancelled || !profile) return;
        setMemberId(profile.member_id || null);
        const capital = profile.share_capital;
        setShareCapital(
          capital == null || capital === "" || !Number.isFinite(Number(capital))
            ? null
            : Math.max(0, Number(capital))
        );
      } catch {
        // Not signed in, or the lookup failed — leave the calculator on the
        // flat product-wide range rather than surfacing an error for what's
        // a read-only simulation tool.
      }
    })();

    return () => { cancelled = true; };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    (async () => {
      setActiveLoanLoading(true);
      setActiveLoanError("");
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          if (!cancelled) setActiveLoanError("Please sign in to check renewal eligibility.");
          return;
        }

        const account = await resolveAccountFromSessionUser(user);
        const memberId = account?.user_id || account?.auth_user_id || user.id;

        const { data: loanRows, error } = await supabase
          .from("loans")
          .select("control_number, principal_amount, loan_amount, monthly_amortization, term, application_date, loan_status")
          .eq("member_id", memberId)
          .order("application_date", { ascending: false });

        if (cancelled) return;
        if (error) { setActiveLoanError(error.message); return; }
        if (!loanRows || loanRows.length === 0) { setActiveLoan(null); return; }

        const controlNumbers = loanRows.map((l) => l.control_number).filter(Boolean);
        const paymentsByLoan = {};
        if (controlNumbers.length) {
          const { data: payments, error: payErr } = await supabase
            .from("loan_payments")
            .select("loan_id, amount_paid, confirmation_status")
            .in("loan_id", controlNumbers);
          if (payErr) { setActiveLoanError(payErr.message); return; }
          (payments || []).forEach((p) => {
            const status = String(p.confirmation_status || "confirmed").toLowerCase();
            if (!CONFIRMED_PAYMENT_STATUSES.has(status)) return;
            const key = String(p.loan_id);
            paymentsByLoan[key] = (paymentsByLoan[key] || 0) + Number(p.amount_paid || 0);
          });
        }

        const enriched = loanRows.map((l) => {
          const principal = Number(l.principal_amount || l.loan_amount || 0);
          const paid = Number(paymentsByLoan[String(l.control_number)] || 0);
          return {
            controlNumber: l.control_number,
            principal,
            paid,
            remaining: Math.max(principal - paid, 0),
            monthly: Number(l.monthly_amortization || 0),
            term: Number(l.term || 0),
            applicationDate: l.application_date,
            status: l.loan_status,
          };
        });

        const active = enriched.find((l) => l.remaining > 0);
        if (cancelled) return;
        setActiveLoan(active || null);
      } catch (err) {
        if (!cancelled) setActiveLoanError(err.message || "Unable to check active loans.");
      } finally {
        if (!cancelled) setActiveLoanLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [open]);

  useEffect(() => {
    if (!activeLoan) setRenewalEnabled(false);
  }, [activeLoan]);

  const selectedType = LOAN_TYPES.find((t) => t.code === loanType) || LOAN_TYPES[0];

  // Cap the simulator at share capital × MIGS multiplier (5× MIGS, 3× Non-MIGS),
  // matching exactly what the real application forms enforce. We only apply the
  // cap once BOTH the prefill (share capital) AND the MIGS label have resolved —
  // migsLabel is null while loading, so using a default multiplier before it
  // arrives could wrongly cap a MIGS member at 3×.
  const migsMultiplier = Number(migsLabel?.loan_multiplier) || 3;

  const monthlyRate = interestRatePercent === null ? null : interestRatePercent / 100;
  const eligibleCapacity = shareCapital == null ? 0 : shareCapital * migsMultiplier;
  // hasEligibilityData = prefill resolved AND migs label resolved
  const hasEligibilityData = memberId != null && migsLabel != null && shareCapital != null;
  const isCappedByEligibility = hasEligibilityData && eligibleCapacity < selectedType.max;

  const result = useMemo(() => {
    const principal = Number(loanAmount || 0);
    const t = Number(term || 0);
    if (!principal || !t || monthlyRate === null) return null;

    if (loanType === "EMERGENCY") {
      if (principal > EMERGENCY_MAX_AMOUNT) return null;
      if (t !== 6 && t !== 12) return null;
      const schedule = computeEmergencySchedule(principal, t, monthlyRate);
      const totalInterest = schedule.reduce((s, r) => s + r.interest, 0);
      const totalRepayment = principal + totalInterest;
      const serviceFee = EMERGENCY_SERVICE_FEE;
      const cbuDeduction = principal * EMERGENCY_CBU_RATE;
      const netRelease = principal - serviceFee - cbuDeduction;
      const firstMonthly = schedule[0]?.total ?? 0;
      const lastMonthly = schedule[schedule.length - 1]?.total ?? 0;
      return { type: "EMERGENCY", principal, term: t, ratePercent: interestRatePercent, schedule, totalInterest, totalRepayment, serviceFee, cbuDeduction, netRelease, firstMonthly, lastMonthly };
    }

    if (loanType === "BONUS") {
      if (!t || t < 1) return null;
      const schedule = computeBonusSchedule(principal, t, monthlyRate);
      const totalInterest = schedule[schedule.length - 1]?.cumulativeInterest ?? 0;
      const lumpSumDue = principal + totalInterest;
      const serviceFee = BONUS_SERVICE_FEE;
      const netRelease = principal - serviceFee;
      return { type: "BONUS", principal, term: t, ratePercent: interestRatePercent, schedule, totalInterest, lumpSumDue, serviceFee, netRelease };
    }

    // Consolidated — add-on interest
    const monthly = principal / t + principal * monthlyRate;
    const totalInterest = principal * monthlyRate * t;
    const totalRepayment = principal + totalInterest;

    const renewalActive = renewalEnabled && !!activeLoan;
    const remainingBalance = renewalActive ? Number(activeLoan.remaining || 0) : 0;
    const netProceeds = renewalActive ? principal - remainingBalance : principal;

    return { type: "CONSOLIDATED", principal, term: t, ratePercent: interestRatePercent, monthly, totalInterest, totalRepayment, renewalActive, remainingBalance, netProceeds };
  }, [loanType, loanAmount, term, monthlyRate, interestRatePercent, renewalEnabled, activeLoan]);

  if (!open) return null;

  const amountNum = Number(loanAmount || 0);
  const rateIsLoading = interestRateLoading || (interestRatePercent === null && !interestRateError);
  const rateDescription = rateIsLoading
    ? "Loading configured rate..."
    : interestRateError
      ? "Configured rate unavailable"
      : `${formatMonthlyRate(interestRatePercent)} interest`;
  const exceedsCapitalLimit =
    hasEligibilityData && amountNum > 0 && amountNum > eligibleCapacity;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-2.5 py-3 sm:px-4 sm:py-6 overflow-y-auto">
      <div className="w-full max-w-[360px] sm:max-w-xl bg-white dark:bg-mdark-elevated rounded-2xl shadow-2xl border border-gray-200 dark:border-mdark-border my-auto flex flex-col max-h-[75vh] sm:max-h-[90vh]">

        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 sm:px-5 sm:py-4 border-b border-gray-100 dark:border-mdark-border bg-gradient-to-r from-[#F3F9F1] to-white dark:from-mdark-accent/10 dark:to-mdark-card rounded-t-2xl shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-member-green dark:bg-mdark-accent flex items-center justify-center shadow-sm">
              <Calculator className="w-4 h-4 text-white" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-gray-900 dark:text-mdark-text">Loan Calculator</h2>
              <p className="text-[11px] text-gray-400 dark:text-mdark-text-muted font-medium">Simulation only — no application submitted</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close calculator"
            className="rounded-lg p-1.5 text-gray-400 dark:text-mdark-text-muted hover:bg-gray-100 dark:hover:bg-mdark-elevated hover:text-gray-700 dark:hover:text-mdark-text transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="overflow-y-auto flex-1 p-3.5 sm:p-5 space-y-4 sm:space-y-5">

          {/* Loan Type */}
          <div>
            <label className="block text-[10px] font-bold text-gray-500 dark:text-mdark-text-secondary uppercase tracking-wider mb-1.5">
              Loan Type
            </label>
            <div className="relative">
              <select
                value={loanType}
                onChange={(e) => handleLoanTypeChange(e.target.value)}
                className="w-full appearance-none border border-gray-200 dark:border-mdark-border rounded-xl px-4 py-2.5 text-sm font-semibold bg-white dark:bg-mdark-elevated text-gray-800 dark:text-mdark-text focus:ring-2 focus:ring-[#66B538] outline-none pr-9"
              >
                {LOAN_TYPES.map((t) => (
                  <option key={t.code} value={t.code} disabled={!t.available}>
                    {t.label}{!t.available ? " — coming soon" : ""}
                  </option>
                ))}
              </select>
              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 dark:text-mdark-text-muted pointer-events-none" />
            </div>
            {loanType === "EMERGENCY" && (
              <p className="text-[11px] text-sky-700 dark:text-sky-400 bg-sky-50 dark:bg-sky-900/20 border border-sky-200 dark:border-sky-800/60 rounded-lg px-2.5 py-1.5 mt-2 leading-snug">
                Max ₱20,000 · 6 or 12 months · {rateDescription}{!rateIsLoading && !interestRateError ? " (diminishing)" : ""} · ₱100 service fee + 2% CBU deducted upon release.
              </p>
            )}
            {loanType === "BONUS" && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/60 rounded-lg px-2.5 py-1.5 mt-2 leading-snug">
                DepEd members only · Single-shot repayment in May or November · {rateDescription} · ₱100 service fee deducted upon release.
              </p>
            )}
          </div>

          {/* Loan Amount */}
          {selectedType.available ? (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[10px] font-bold text-gray-500 dark:text-mdark-text-secondary uppercase tracking-wider">Loan Amount</label>
                <span className="text-lg font-extrabold text-member-green dark:text-mdark-accent">{formatPHP(amountNum)}</span>
              </div>

              <div className="mb-3">
                <div className="relative">
                  <select
                    value={isCustomAmount ? "custom" : String(amountNum)}
                    onChange={(e) => {
                      if (e.target.value === "custom") { setIsCustomAmount(true); return; }
                      setIsCustomAmount(false);
                      setLoanAmount(Number(e.target.value));
                    }}
                    className="w-full appearance-none border border-gray-200 dark:border-mdark-border rounded-xl px-4 py-2.5 text-sm font-semibold bg-white dark:bg-mdark-elevated text-gray-800 dark:text-mdark-text focus:ring-2 focus:ring-primary outline-none pr-9"
                  >
                    {(loanType === "EMERGENCY" ? EMERGENCY_AMOUNT_QUICK_PICKS : loanType === "BONUS" ? BONUS_AMOUNT_QUICK_PICKS : CONSOLIDATED_AMOUNT_QUICK_PICKS)
                      .filter((v) => v >= selectedType.min && v <= selectedType.max)
                      .map((v) => (
                        <option key={v} value={v}>{formatPHP(v)}</option>
                      ))}
                    <option value="custom">Custom amount…</option>
                  </select>
                  <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 dark:text-mdark-text-muted pointer-events-none" />
                </div>

                {isCustomAmount && (
                  <div className="relative mt-2">
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm font-semibold text-gray-400 dark:text-mdark-text-muted">₱</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={loanAmount === "" ? "" : formatWithCommas(loanAmount)}
                      onChange={(e) => {
                        const raw = stripCommas(e.target.value);
                        setLoanAmount(raw === "" ? "" : Number(raw));
                      }}
                      onBlur={(e) => {
                        const raw = stripCommas(e.target.value);
                        if (raw === "") return;
                        const clamped = Math.min(Math.max(Number(raw), selectedType.min), selectedType.max);
                        if (clamped !== Number(raw)) setLoanAmount(clamped);
                      }}
                      className="w-full border border-gray-200 dark:border-mdark-border rounded-xl pl-8 pr-4 py-2.5 text-sm font-semibold bg-white dark:bg-mdark-elevated text-gray-800 dark:text-mdark-text focus:ring-2 focus:ring-primary outline-none"
                      placeholder={`Between ${formatPHPCompact(selectedType.min)} and ${formatPHPCompact(selectedType.max)}`}
                    />
                  </div>
                )}

                <div className="flex justify-between text-[10px] text-gray-400 dark:text-mdark-text-muted font-medium mt-1.5">
                  <span>Min {formatPHPCompact(selectedType.min)}</span>
                  <span>Product max {formatPHPCompact(selectedType.max)}</span>
                </div>

                {exceedsCapitalLimit && (
                  <p
                    role="status"
                    aria-live="polite"
                    aria-atomic="true"
                    className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/60 rounded-lg px-2.5 py-1.5 mt-2 leading-snug"
                  >
                    The proposed amount is {formatPHP(amountNum)} due to exceeding {migsMultiplier}× of the member&apos;s capital.
                  </p>
                )}

                {isCappedByEligibility && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/60 rounded-lg px-2.5 py-1.5 mt-2 leading-snug">
                    Your eligibility ceiling is {formatPHPCompact(shareCapital)} share capital × {migsMultiplier}× ({migsLabel?.label ?? "Non-MIGS"}) = <span className="font-bold">{formatPHPCompact(eligibleCapacity)}</span>. You can still simulate a higher amount up to the product max of {formatPHPCompact(selectedType.max)}.
                  </p>
                )}
              </div>
            </div>
          ) : (
            <p className="text-xs text-gray-500 dark:text-mdark-text-secondary italic px-3 py-2 bg-gray-50 dark:bg-mdark-elevated rounded-xl border border-gray-200 dark:border-mdark-border">
              This loan type is not yet available for simulation.
            </p>
          )}

          {/* Term / Rate — varies per loan type */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-[10px] font-bold text-gray-500 dark:text-mdark-text-secondary uppercase tracking-wider">
                {loanType === "BONUS" ? "Months Until Bonus Payout" : "Term"}
              </label>
              <span className="text-sm font-extrabold text-gray-800 dark:text-mdark-text">{term} months</span>
            </div>
            {loanType === "EMERGENCY" ? (
              <div className="grid grid-cols-2 gap-2">
                {[6, 12].map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTerm(t)}
                    className={`text-xs font-bold py-2.5 rounded-xl border transition-colors ${
                      Number(term) === t
                        ? "bg-member-green text-white border-member-green dark:bg-mdark-accent dark:border-mdark-accent shadow-sm"
                        : "bg-white dark:bg-mdark-elevated text-gray-600 dark:text-mdark-text-secondary border-gray-200 dark:border-mdark-border hover:border-[#66B538] dark:hover:border-green-500 hover:text-member-green dark:hover:text-mdark-accent"
                    }`}
                  >
                    {t} months
                  </button>
                ))}
              </div>
            ) : loanType === "BONUS" ? (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {BONUS_CYCLES.map((c) => {
                    const t = monthsUntilMonth(c.month);
                    return (
                      <button
                        key={c.code}
                        type="button"
                        onClick={() => setTerm(t)}
                        className={`text-xs font-bold py-2 px-2 rounded-xl border transition-colors text-center leading-tight ${
                          Number(term) === t
                            ? "bg-member-green text-white border-member-green dark:bg-mdark-accent dark:border-mdark-accent shadow-sm"
                            : "bg-white dark:bg-mdark-elevated text-gray-600 dark:text-mdark-text-secondary border-gray-200 dark:border-mdark-border hover:border-[#66B538] dark:hover:border-green-500 hover:text-member-green dark:hover:text-mdark-accent"
                        }`}
                      >
                        {c.label}
                        <span className="block text-[10px] font-semibold opacity-80">{t} {t === 1 ? "month" : "months"} left</span>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <span className="text-[11px] text-gray-400 dark:text-mdark-text-muted shrink-0">Custom:</span>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    step={1}
                    value={term}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === "") { setTerm(""); return; }
                      const n = Math.floor(Number(raw));
                      if (Number.isFinite(n)) setTerm(n);
                    }}
                    onBlur={() => {
                      if (term === "" || term == null) { setTerm(1); return; }
                      setTerm(Math.min(Math.max(Number(term), 1), 12));
                    }}
                    className="w-20 border rounded-lg px-2.5 py-1.5 text-sm font-semibold text-center bg-white dark:bg-mdark-elevated text-gray-900 dark:text-mdark-text focus:ring-2 focus:ring-[#66B538] outline-none border-gray-200 dark:border-mdark-border"
                  />
                  <span className="text-[11px] text-gray-400 dark:text-mdark-text-muted">months (1–12)</span>
                </div>
                {/* Current database rate */}
                <div className="mt-3">
                  <p className="text-[10px] font-bold text-gray-500 dark:text-mdark-text-secondary uppercase tracking-wider mb-1.5">Interest Rate</p>
                  <div className="flex items-center justify-between rounded-xl border border-[#D8EBD3] dark:border-mdark-accent/30 bg-[#F3F9F1] dark:bg-mdark-accent/15 px-3 py-2.5">
                    <div>
                      <p className="text-xs font-bold text-gray-800 dark:text-mdark-text">Current Bonus Loan policy rate</p>
                      <p className="text-[11px] text-gray-500 dark:text-mdark-text-secondary">Loaded from Loan Policies</p>
                    </div>
                    <span className="text-sm font-extrabold text-member-green dark:text-mdark-accent">
                      {rateIsLoading ? "Loading…" : interestRateError ? "Unavailable" : formatMonthlyRate(interestRatePercent)}
                    </span>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="grid grid-cols-5 gap-1.5">
                  {[12, 24, 36, 48, 60].map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTerm(t)}
                      className={`text-xs font-bold py-2 rounded-xl border transition-colors ${
                        Number(term) === t
                          ? "bg-member-green text-white border-member-green dark:bg-mdark-accent dark:border-mdark-accent shadow-sm"
                          : "bg-white dark:bg-mdark-elevated text-gray-600 dark:text-mdark-text-secondary border-gray-200 dark:border-mdark-border hover:border-[#66B538] dark:hover:border-green-500 hover:text-member-green dark:hover:text-mdark-accent"
                      }`}
                    >
                      {t} mo
                    </button>
                  ))}
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <span className="text-[11px] text-gray-400 dark:text-mdark-text-muted shrink-0">Custom:</span>
                  <input
                    type="number"
                    min={TERM_MIN}
                    max={TERM_MAX}
                    step={1}
                    value={term}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === "") { setTerm(""); return; }
                      const n = Math.floor(Number(raw));
                      if (Number.isFinite(n)) setTerm(n);
                    }}
                    onBlur={() => {
                      if (term === "" || term == null) { setTerm(TERM_MIN); return; }
                      setTerm(Math.min(Math.max(Number(term), TERM_MIN), TERM_MAX));
                    }}
                    className={`w-20 border rounded-lg px-2.5 py-1.5 text-sm font-semibold text-center bg-white dark:bg-mdark-elevated text-gray-900 dark:text-mdark-text focus:ring-2 focus:ring-[#66B538] outline-none ${
                      term !== "" && (Number(term) < TERM_MIN || Number(term) > TERM_MAX)
                        ? "border-red-300 dark:border-red-700 text-red-600 dark:text-red-400"
                        : "border-gray-200 dark:border-mdark-border"
                    }`}
                  />
                  <span className="text-[11px] text-gray-400 dark:text-mdark-text-muted">months ({TERM_MIN}–{TERM_MAX})</span>
                </div>
              </>
            )}
          </div>

          {/* Results panel */}
          {rateIsLoading || interestRateError ? (
            <div
              className={`rounded-2xl border py-8 px-4 text-center ${
                interestRateError
                  ? "border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20"
                  : "border-gray-100 dark:border-mdark-border bg-gray-50 dark:bg-mdark-elevated/60"
              }`}
              role={interestRateError ? "alert" : "status"}
              aria-live="polite"
            >
              <p className={`text-sm font-bold ${interestRateError ? "text-red-800 dark:text-red-300" : "text-gray-500 dark:text-mdark-text-secondary"}`}>
                {interestRateError ? "Interest rate unavailable" : "Loading current interest rate…"}
              </p>
              <p className={`text-xs mt-1 ${interestRateError ? "text-red-700 dark:text-red-300" : "text-gray-400 dark:text-mdark-text-muted"}`}>
                {interestRateError || "The calculator will update when the database rate is loaded."}
              </p>
              {interestRateError && (
                <p className="text-xs text-red-700 dark:text-red-300 mt-1">Check Loan Policies, then reopen the calculator.</p>
              )}
            </div>
          ) : result ? (
            result.type === "EMERGENCY" ? (
              <div className="rounded-2xl border border-[#D8EBD3] dark:border-mdark-accent/30 bg-[#F3F9F1] dark:bg-mdark-accent/15 overflow-hidden">
                {/* Header — range since installments vary */}
                <div className="px-5 py-4 bg-member-green dark:bg-mdark-elevated text-white dark:text-mdark-text text-center">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-green-200 dark:text-mdark-text-secondary mb-1">Monthly Payment Range</p>
                  <p className="text-2xl font-extrabold tracking-tight">
                    {formatPHP(result.lastMonthly)} – {formatPHP(result.firstMonthly)}
                  </p>
                  <p className="text-[11px] text-green-200 dark:text-mdark-text-secondary mt-1">decreasing each month · {result.term} payments</p>
                </div>

                {/* Summary stats */}
                <div className="grid grid-cols-2 divide-x divide-[#D8EBD3] dark:divide-mdark-accent/30 border-b border-[#D8EBD3] dark:border-mdark-accent/30">
                  <div className="px-4 py-3 text-center">
                    <div className="flex items-center justify-center gap-1 mb-0.5">
                      <TrendingUp className="w-3 h-3 text-member-green dark:text-mdark-accent" />
                      <p className="text-[10px] font-bold text-[#2d6a38] dark:text-mdark-accent uppercase tracking-wider">Total Interest</p>
                    </div>
                    <p className="text-base font-extrabold text-gray-900 dark:text-mdark-text">{formatPHP(result.totalInterest)}</p>
                  </div>
                  <div className="px-4 py-3 text-center">
                    <div className="flex items-center justify-center gap-1 mb-0.5">
                      <Wallet className="w-3 h-3 text-member-green dark:text-mdark-accent" />
                      <p className="text-[10px] font-bold text-[#2d6a38] dark:text-mdark-accent uppercase tracking-wider">Total Repayment</p>
                    </div>
                    <p className="text-base font-extrabold text-gray-900 dark:text-mdark-text">{formatPHP(result.totalRepayment)}</p>
                  </div>
                </div>

                {/* Deductions on release */}
                <div className="px-4 py-3 border-b border-[#D8EBD3] dark:border-mdark-accent/30 space-y-1.5">
                  <p className="text-[10px] font-bold text-gray-400 dark:text-mdark-text-muted uppercase tracking-wider mb-1">Deductions Upon Release</p>
                  <FormulaRow label="Gross loan" value={formatPHP(result.principal)} />
                  <FormulaRow label="− Service fee" value={`− ${formatPHP(result.serviceFee)}`} />
                  <FormulaRow label="− CBU (2%)" value={`− ${formatPHP(result.cbuDeduction)}`} />
                  <div className="border-t border-dashed border-[#D8EBD3] dark:border-mdark-accent/30 pt-1.5">
                    <FormulaRow label="Net amount you receive" value={formatPHP(result.netRelease)} highlight />
                  </div>
                </div>

                {/* Month-by-month schedule — always visible */}
                <div className="px-4 py-3 border-t border-[#D8EBD3] dark:border-mdark-accent/30">
                  <p className="text-[10px] font-bold text-gray-400 dark:text-mdark-text-muted uppercase tracking-wider mb-2">Amortization Schedule ({formatMonthlyRate(result.ratePercent)} diminishing)</p>
                  <table className="w-full text-[11px]">
                    <thead>
                      <tr className="bg-[#eaf5e4] dark:bg-mdark-accent/20 rounded">
                        <th className="text-left px-2 py-1.5 font-bold text-[#2d6a38] dark:text-mdark-accent rounded-l">Mo.</th>
                        <th className="text-right px-2 py-1.5 font-bold text-[#2d6a38] dark:text-mdark-accent">Principal</th>
                        <th className="text-right px-2 py-1.5 font-bold text-[#2d6a38] dark:text-mdark-accent">Interest</th>
                        <th className="text-right px-2 py-1.5 font-bold text-[#2d6a38] dark:text-mdark-accent">Total</th>
                        <th className="text-right px-2 py-1.5 font-bold text-[#2d6a38] dark:text-mdark-accent rounded-r">Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.schedule.map((row, i) => (
                        <tr
                          key={row.month}
                          className={`border-b border-[#D8EBD3]/60 dark:border-mdark-accent/20 ${i % 2 === 0 ? "" : "bg-[#f9fdf7] dark:bg-mdark-accent/10"}`}
                        >
                          <td className="px-2 py-1.5 font-bold text-gray-600 dark:text-mdark-text-secondary">{row.month}</td>
                          <td className="px-2 py-1.5 text-right text-gray-700 dark:text-mdark-text">{formatPHP(row.principal)}</td>
                          <td className="px-2 py-1.5 text-right text-red-600 dark:text-red-400">{formatPHP(row.interest)}</td>
                          <td className="px-2 py-1.5 text-right font-bold text-gray-900 dark:text-mdark-text">{formatPHP(row.total)}</td>
                          <td className="px-2 py-1.5 text-right text-gray-500 dark:text-mdark-text-secondary">{formatPHP(row.balance)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-[#D8EBD3] dark:border-mdark-accent/30 bg-[#eaf5e4] dark:bg-mdark-accent/20">
                        <td className="px-2 py-1.5 font-bold text-[#2d6a38] dark:text-mdark-accent text-[10px] uppercase">Total</td>
                        <td className="px-2 py-1.5 text-right font-bold text-gray-800 dark:text-mdark-text">{formatPHP(result.principal)}</td>
                        <td className="px-2 py-1.5 text-right font-bold text-red-600 dark:text-red-400">{formatPHP(result.totalInterest)}</td>
                        <td className="px-2 py-1.5 text-right font-bold text-gray-900 dark:text-mdark-text">{formatPHP(result.totalRepayment)}</td>
                        <td className="px-2 py-1.5 text-right font-bold text-gray-400 dark:text-mdark-text-muted">₱0.00</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Summary footer */}
                <div className="px-4 py-3 flex items-center gap-4 flex-wrap border-t border-[#D8EBD3] dark:border-mdark-accent/30">
                  <div className="flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-gray-400 dark:text-mdark-text-muted" />
                    <span className="text-[11px] text-gray-500 dark:text-mdark-text-secondary font-medium">Loan: <span className="font-bold text-gray-700 dark:text-mdark-text">{formatPHP(result.principal)}</span></span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-gray-400 dark:text-mdark-text-muted" />
                    <span className="text-[11px] text-gray-500 dark:text-mdark-text-secondary font-medium">Rate: <span className="font-bold text-gray-700 dark:text-mdark-text">{formatMonthlyRate(result.ratePercent)} diminishing</span></span>
                  </div>
                </div>
              </div>
            ) : result.type === "BONUS" ? (
              <div className="rounded-2xl border border-[#D8EBD3] dark:border-mdark-accent/30 bg-[#F3F9F1] dark:bg-mdark-accent/15 overflow-hidden">
                {/* Header — lump sum due at bonus month */}
                <div className="px-5 py-4 bg-member-green dark:bg-mdark-elevated text-white dark:text-mdark-text text-center">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-green-200 dark:text-mdark-text-secondary mb-1">Lump-Sum Due at Payout Month</p>
                  <p className="text-3xl font-extrabold tracking-tight">{formatPHP(result.lumpSumDue)}</p>
                  <p className="text-[11px] text-green-200 dark:text-mdark-text-secondary mt-1">
                    {result.principal > 0 ? `${formatPHP(result.principal)} principal + ${formatPHP(result.totalInterest)} interest` : ""}
                  </p>
                </div>

                {/* Summary stats */}
                <div className="grid grid-cols-2 divide-x divide-[#D8EBD3] dark:divide-mdark-accent/30 border-b border-[#D8EBD3] dark:border-mdark-accent/30">
                  <div className="px-4 py-3 text-center">
                    <div className="flex items-center justify-center gap-1 mb-0.5">
                      <TrendingUp className="w-3 h-3 text-member-green dark:text-mdark-accent" />
                      <p className="text-[10px] font-bold text-[#2d6a38] dark:text-mdark-accent uppercase tracking-wider">Total Interest</p>
                    </div>
                    <p className="text-base font-extrabold text-gray-900 dark:text-mdark-text">{formatPHP(result.totalInterest)}</p>
                  </div>
                  <div className="px-4 py-3 text-center">
                    <div className="flex items-center justify-center gap-1 mb-0.5">
                      <Wallet className="w-3 h-3 text-member-green dark:text-mdark-accent" />
                      <p className="text-[10px] font-bold text-[#2d6a38] dark:text-mdark-accent uppercase tracking-wider">Net Release</p>
                    </div>
                    <p className="text-base font-extrabold text-gray-900 dark:text-mdark-text">{formatPHP(result.netRelease)}</p>
                    <p className="text-[10px] text-gray-400 dark:text-mdark-text-muted">after ₱100 service fee</p>
                  </div>
                </div>

                {/* Interest accrual table */}
                <div className="px-4 py-3">
                  <p className="text-[10px] font-bold text-gray-400 dark:text-mdark-text-muted uppercase tracking-wider mb-2">
                    Interest Accrual ({formatMonthlyRate(result.ratePercent)} · single-shot repayment)
                  </p>
                  <table className="w-full text-[11px]">
                    <thead>
                      <tr className="bg-[#eaf5e4] dark:bg-mdark-accent/20">
                        <th className="text-left px-2 py-1.5 font-bold text-[#2d6a38] dark:text-mdark-accent rounded-l">Mo.</th>
                        <th className="text-right px-2 py-1.5 font-bold text-[#2d6a38] dark:text-mdark-accent">Interest</th>
                        <th className="text-right px-2 py-1.5 font-bold text-[#2d6a38] dark:text-mdark-accent">Cumulative Int.</th>
                        <th className="text-right px-2 py-1.5 font-bold text-[#2d6a38] dark:text-mdark-accent rounded-r">Total Due</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.schedule.map((row, i) => (
                        <tr
                          key={row.month}
                          className={`border-b border-[#D8EBD3]/60 dark:border-mdark-accent/20 ${i % 2 === 0 ? "" : "bg-[#f9fdf7] dark:bg-mdark-accent/10"}`}
                        >
                          <td className="px-2 py-1.5 font-bold text-gray-600 dark:text-mdark-text-secondary">{row.month}</td>
                          <td className="px-2 py-1.5 text-right text-red-600 dark:text-red-400">{formatPHP(row.interestCharge)}</td>
                          <td className="px-2 py-1.5 text-right text-gray-500 dark:text-mdark-text-secondary">{formatPHP(row.cumulativeInterest)}</td>
                          <td className="px-2 py-1.5 text-right font-bold text-gray-900 dark:text-mdark-text">{formatPHP(row.totalDue)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-[#D8EBD3] dark:border-mdark-accent/30 bg-[#eaf5e4] dark:bg-mdark-accent/20">
                        <td className="px-2 py-1.5 font-bold text-[#2d6a38] dark:text-mdark-accent text-[10px] uppercase" colSpan={2}>Final payout month</td>
                        <td className="px-2 py-1.5 text-right font-bold text-red-600 dark:text-red-400">{formatPHP(result.totalInterest)}</td>
                        <td className="px-2 py-1.5 text-right font-bold text-gray-900 dark:text-mdark-text">{formatPHP(result.lumpSumDue)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Footer */}
                <div className="px-4 py-3 flex items-center gap-4 flex-wrap border-t border-[#D8EBD3] dark:border-mdark-accent/30">
                  <div className="flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-gray-400 dark:text-mdark-text-muted" />
                    <span className="text-[11px] text-gray-500 dark:text-mdark-text-secondary font-medium">Loan: <span className="font-bold text-gray-700 dark:text-mdark-text">{formatPHP(result.principal)}</span></span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-gray-400 dark:text-mdark-text-muted" />
                    <span className="text-[11px] text-gray-500 dark:text-mdark-text-secondary font-medium">Rate: <span className="font-bold text-gray-700 dark:text-mdark-text">{formatMonthlyRate(result.ratePercent)} flat</span></span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-[#D8EBD3] dark:border-mdark-accent/30 bg-[#F3F9F1] dark:bg-mdark-accent/15 overflow-hidden">
                {/* Primary stat */}
                <div className="px-5 py-4 bg-member-green dark:bg-mdark-elevated text-white dark:text-mdark-text text-center">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-green-200 dark:text-mdark-text-secondary mb-1">Monthly Amortization</p>
                  <p className="text-3xl font-extrabold tracking-tight">{formatPHP(result.monthly)}</p>
                  <p className="text-[11px] text-green-200 dark:text-mdark-text-secondary mt-1">per month for {result.term} months</p>
                </div>

                {/* Secondary stats */}
                <div className="grid grid-cols-2 divide-x divide-[#D8EBD3] dark:divide-mdark-accent/30 border-b border-[#D8EBD3] dark:border-mdark-accent/30">
                  <div className="px-4 py-3 text-center">
                    <div className="flex items-center justify-center gap-1 mb-0.5">
                      <TrendingUp className="w-3 h-3 text-member-green dark:text-mdark-accent" />
                      <p className="text-[10px] font-bold text-[#2d6a38] dark:text-mdark-accent uppercase tracking-wider">Total Interest</p>
                    </div>
                    <p className="text-base font-extrabold text-gray-900 dark:text-mdark-text">{formatPHP(result.totalInterest)}</p>
                  </div>
                  <div className="px-4 py-3 text-center">
                    <div className="flex items-center justify-center gap-1 mb-0.5">
                      <Wallet className="w-3 h-3 text-member-green dark:text-mdark-accent" />
                      <p className="text-[10px] font-bold text-[#2d6a38] dark:text-mdark-accent uppercase tracking-wider">Total Repayment</p>
                    </div>
                    <p className="text-base font-extrabold text-gray-900 dark:text-mdark-text">{formatPHP(result.totalRepayment)}</p>
                  </div>
                </div>

                {/* Formula breakdown (collapsible) */}
                <div className="border-b border-[#D8EBD3] dark:border-mdark-accent/30">
                  <button
                    type="button"
                    onClick={() => setShowFormula((v) => !v)}
                    className="w-full flex items-center justify-between px-4 py-2.5 text-left hover:bg-[#eaf5e4] dark:hover:bg-mdark-accent/15 transition-colors"
                  >
                    <span className="flex items-center gap-1.5 text-[11px] font-bold text-member-green dark:text-mdark-accent">
                      <Info className="w-3.5 h-3.5" /> How is this computed?
                    </span>
                    <ChevronDown className={`w-3.5 h-3.5 text-member-green dark:text-mdark-accent transition-transform ${showFormula ? "rotate-180" : ""}`} />
                  </button>
                  {showFormula && (
                    <div className="px-4 pb-3 space-y-1.5 text-xs">
                      <p className="text-[10px] font-bold text-gray-400 dark:text-mdark-text-muted uppercase tracking-wider mb-2">Interest Computation (Add-on, {formatMonthlyRate(result.ratePercent)})</p>
                      <FormulaRow label="Principal" value={formatPHP(result.principal)} />
                      <FormulaRow label="× Interest rate" value={formatMonthlyRate(result.ratePercent)} />
                      <FormulaRow label={`× Term (${result.term} months)`} value={`= ${formatPHP(result.totalInterest)}`} highlight />
                      <div className="border-t border-dashed border-[#D8EBD3] dark:border-mdark-accent/30 pt-1.5 mt-1.5 space-y-1">
                        <FormulaRow label="Principal ÷ Term" value={formatPHP(result.principal / result.term)} />
                        <FormulaRow label="+ Monthly interest" value={formatPHP(result.principal * (result.ratePercent / 100))} />
                        <FormulaRow label="= Monthly amortization" value={formatPHP(result.monthly)} highlight />
                      </div>
                    </div>
                  )}
                </div>

                {/* Summary row */}
                <div className="px-4 py-3 flex items-center gap-4 flex-wrap">
                  <div className="flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-gray-400 dark:text-mdark-text-muted" />
                    <span className="text-[11px] text-gray-500 dark:text-mdark-text-secondary font-medium">Loan amount: <span className="font-bold text-gray-700 dark:text-mdark-text">{formatPHP(result.principal)}</span></span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-gray-400 dark:text-mdark-text-muted" />
                    <span className="text-[11px] text-gray-500 dark:text-mdark-text-secondary font-medium">Rate: <span className="font-bold text-gray-700 dark:text-mdark-text">{formatMonthlyRate(result.ratePercent)} add-on</span></span>
                  </div>
                </div>

                {/* Renewal breakdown */}
                {result.renewalActive && (
                  <div className="border-t border-[#D8EBD3] dark:border-mdark-accent/30 bg-white dark:bg-mdark-elevated mx-0 p-4 space-y-2">
                    <p className="text-[10px] font-extrabold text-member-green dark:text-mdark-accent uppercase tracking-wider mb-2">Renewal Breakdown</p>
                    <FormulaRow label="New gross loan" value={formatPHP(result.principal)} />
                    <FormulaRow label="Less: remaining balance" value={`− ${formatPHP(result.remainingBalance)}`} />
                    <div className="border-t border-dashed border-gray-200 dark:border-mdark-border pt-2">
                      <FormulaRow label="Net proceeds to you" value={formatPHP(result.netProceeds)} highlight />
                    </div>
                    {result.netProceeds <= 0 && (
                      <div className="flex items-start gap-2 text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-800 rounded-xl p-2.5 mt-2">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>Net proceeds are zero or negative. Policy requires positive net proceeds for renewal to proceed.</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          ) : (
            <div className="rounded-2xl border border-gray-100 dark:border-mdark-border bg-gray-50 dark:bg-mdark-elevated/60 py-8 text-center">
              <div className="w-12 h-12 rounded-full bg-[#EAF1EB] dark:bg-mdark-accent/15 flex items-center justify-center mx-auto mb-3">
                <Calculator className="w-5 h-5 text-member-green dark:text-mdark-accent" />
              </div>
              <p className="text-sm font-bold text-gray-500 dark:text-mdark-text-secondary">Adjust the amount and term</p>
              <p className="text-xs text-gray-400 dark:text-mdark-text-muted mt-1">Your monthly amortization will appear here.</p>
            </div>
          )}

          {/* Renewal toggle — Consolidated only */}
          {loanType === "CONSOLIDATED" && (
          <div className={`rounded-xl border p-3.5 transition-colors ${
            renewalEnabled ? "border-member-green/30 dark:border-mdark-accent/30 bg-[#F3F9F1] dark:bg-mdark-accent/15" : "border-gray-200 dark:border-mdark-border bg-gray-50 dark:bg-mdark-elevated"
          }`}>
            <div className="flex items-start gap-3">
              <RefreshCw className={`w-4 h-4 mt-0.5 shrink-0 ${renewalEnabled ? "text-member-green dark:text-mdark-accent" : "text-gray-400 dark:text-mdark-text-muted"}`} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-gray-800 dark:text-mdark-text">Simulate Loan Renewal</p>
                  <label className={`relative inline-flex items-center ${activeLoan ? "cursor-pointer" : "cursor-not-allowed opacity-40"}`}>
                    <input
                      type="checkbox"
                      className="sr-only peer"
                      checked={renewalEnabled}
                      onChange={(e) => setRenewalEnabled(e.target.checked)}
                      disabled={!activeLoan}
                    />
                    <span className="w-9 h-5 bg-gray-300 dark:bg-mdark-elevated rounded-full peer-checked:bg-member-green transition-colors relative">
                      <span className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${renewalEnabled ? "translate-x-4" : ""}`} />
                    </span>
                  </label>
                </div>
                {activeLoanLoading ? (
                  <p className="text-[11px] text-gray-400 dark:text-mdark-text-muted mt-1">Checking your active loans…</p>
                ) : activeLoanError ? (
                  <p className="text-[11px] text-red-500 dark:text-red-400 mt-1">{activeLoanError}</p>
                ) : activeLoan ? (
                  <p className="text-[11px] text-gray-500 dark:text-mdark-text-secondary mt-1">
                    Active loan <span className="font-semibold text-gray-700 dark:text-mdark-text">{activeLoan.controlNumber}</span> — remaining{" "}
                    <span className="font-semibold text-member-green dark:text-mdark-accent">{formatPHP(activeLoan.remaining)}</span>
                  </p>
                ) : (
                  <p className="text-[11px] text-gray-400 dark:text-mdark-text-muted mt-1">No active loan found — renewal simulation unavailable.</p>
                )}
              </div>
            </div>
          </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 sm:px-5 sm:py-3.5 border-t border-gray-100 dark:border-mdark-border flex items-center justify-between bg-gray-50 dark:bg-mdark-elevated rounded-b-2xl shrink-0">
          <p className="text-[10px] text-gray-400 dark:text-mdark-text-muted font-medium uppercase tracking-wider">
            Read-only · Figures are indicative
          </p>
          <button
            type="button"
            onClick={onClose}
            className="bg-member-green hover:bg-[#154718] dark:bg-mdark-accent dark:hover:bg-mdark-accent/90 text-white text-sm font-bold px-5 py-2 rounded-xl transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

function FormulaRow({ label, value, highlight = false }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-gray-500 dark:text-mdark-text-secondary text-xs">{label}</span>
      <span className={`font-bold text-xs ${highlight ? "text-member-green dark:text-mdark-accent" : "text-gray-800 dark:text-mdark-text"}`}>{value}</span>
    </div>
  );
}
