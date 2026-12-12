import React, { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import LoanSubmittedDialog from '../components/LoanSubmittedDialog';
import { fetchLoanForRevisionEdit, fetchLoanPrefill, resubmitLoanRevision, submitUnifiedLoan } from './loanSubmission';
import { buildEmergencyPayload, computeLoan, formatMonthlyInterestRate } from './loanComputeApi';
import { formatTinNumber, TIN_FORMATTED_MAX_LENGTH } from './tinFormat';
import { supabase } from '../supabaseClient';
import { classifyStress, recommendFromOptions, RECOMMENDED_STRESS_PCT, STRESS_INDEX_CEILING } from '../utils/stressIndex';
import { resolveAccountFromSessionUser } from '../utils/sessionIdentity';
import { useMigsLabel } from '../hooks/useMigsLabel';
import { useLoanEligibility } from '../hooks/useLoanEligibility';
import { useNotification } from '../contex/NotificationContext';
import { formatWithCommas } from '../utils/numberFormat';
import MobileFormStepper from '../components/MobileFormStepper';

const TERM_OPTIONS = [6, 12];
const EMERGENCY_LOAN_AMOUNT_OPTIONS = ['10000', '20000'];

const generateControlNumber = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const random = String(Math.floor(1000 + Math.random() * 9000));
  return `EL-${year}${month}${day}-${random}`;
};
const numberToWords = (num) => {
  if (num === '' || num === undefined || num === null) return '';
  
  num = parseInt(num, 10);
  if (isNaN(num)) return '';
  
  const ones = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
  const teens = ['ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  const scales = ['', 'thousand', 'million', 'billion', 'trillion'];

  const convertHundreds = (n) => {
    let result = '';
    if (n >= 100) {
      result += ones[Math.floor(n / 100)] + ' hundred ';
      n %= 100;
    }
    if (n >= 20) {
      result += tens[Math.floor(n / 10)];
      if (n % 10 > 0) result += ' ' + ones[n % 10];
    } else if (n >= 10) {
      result += teens[n - 10];
    } else if (n > 0) {
      result += ones[n];
    }
    return result.trim();
  };

  if (num === 0) return 'zero';

  let words = '';
  let scaleIndex = 0;

  while (num > 0) {
    if (num % 1000 !== 0) {
      words = convertHundreds(num % 1000) + ' ' + scales[scaleIndex] + ' ' + words;
    }
    num = Math.floor(num / 1000);
    scaleIndex++;
  }

  return words.trim().replace(/\s+/g, ' ');
};


function Emergency_Loan() {
  const navigate = useNavigate();
  const [submittedOpen, setSubmittedOpen] = useState(false);
  const { addNotification } = useNotification();
  const [searchParams] = useSearchParams();
  const editControlNumber = searchParams.get('editControlNumber') || '';
  const isRevisionEdit = Boolean(editControlNumber);
  const [revisionRemarks, setRevisionRemarks] = useState('');
  const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000';
  const PDF_PREVIEW_WINDOW_NAME = 'emergency-loan-preview';
  const inputStyles = 'border border-gray-300 rounded-md px-3 py-2 focus:ring-2 focus:ring-primary outline-none w-full bg-white text-sm transition-all';
  const readOnlyInputStyles = 'border border-gray-300 rounded-md px-3 py-2 outline-none w-full bg-gray-100 text-sm text-gray-700 cursor-not-allowed';
  const labelStyles = 'block text-xs font-bold text-gray-700 mb-1';
  const sectionHeader = 'bg-primary-deep text-white px-4 py-2 rounded-t-lg flex items-center gap-2 font-bold uppercase tracking-wide';

  const [loading, setLoading] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [showSummary, setShowSummary] = useState(false);
  const [mobileStep, setMobileStep] = useState(0);
  const formRef = useRef(null);
  const mobileSteps = [
    { id: 'borrower', label: "Borrower's Information" },
    { id: 'agreement', label: 'Loan Agreement' },
    { id: 'deed', label: 'Deed of Assignment' },
    { id: 'review', label: 'Review & Submit' },
  ];
  const [formData, setFormData] = useState({
    application_type: 'New',
    control_no: editControlNumber || generateControlNumber(),
    date_applied: new Date().toISOString().split('T')[0],
    surname: '',
    first_name: '',
    middle_name: '',
    contact_no: '',
    latest_net_pay: '',
    share_capital: '',
    residence_address: '',
    date_of_birth: '',
    age: '',
    civil_status: '',
    gender: '',
    tin_no: '',
    gsis_sss_no: '',
    employer_name: '',
    office_address: '',
    spouse_name: '',
    spouse_occupation: '',
    loan_amount_words: '',
    loan_amount_numeric: '',
    loan_purpose: '',
    loan_purpose_other: '',
    loan_term_months: '',
    monthly_amortization: '',
    total_interest: '',
    source_of_income: '',
    payment_start_date: '',
    user_email: '',
    member_class: '',  // Empty until live MIGS label loads.
    borrower_id_type: '',
    borrower_id_number: '',
  });

  const [calcResult, setCalcResult] = useState(null);
  const [existingLoan, setExistingLoan] = useState(null);
  const [borrowerMemberId, setBorrowerMemberId] = useState(null);
  const { data: migsLabel, status: migsLabelStatus } = useMigsLabel(borrowerMemberId);
  const { data: eligibility, status: eligibilityStatus } = useLoanEligibility(borrowerMemberId, { loanType: 'emergency' });
  const canApplyNew = eligibility ? Boolean(eligibility.can_apply_new) : true;
  const canRenew = eligibility ? Boolean(eligibility.can_renew) : true;
  const eligibilityReady = eligibilityStatus === 'ready';
  // The PDF's New/Renewal tick comes from the form, which starts on "New" and
  // only flips to Renewal once eligibility has loaded. Hold Print/Download until
  // then so the default can't be stamped by mistake. "error" also releases it so
  // a failed lookup never leaves the buttons stuck.
  const pdfNotReady = !(eligibilityStatus === 'ready' || eligibilityStatus === 'error');
  const [amortizationSchedule, setAmortizationSchedule] = useState([]);
  const [breakdownDetails, setBreakdownDetails] = useState(null);
  const [interestRatePercent, setInterestRatePercent] = useState(null);
  const [interestRateStatus, setInterestRateStatus] = useState('idle');
  const [renewalError, setRenewalError] = useState('');
  const [sixMonthOverride, setSixMonthOverride] = useState(false);

  const isRenewal = String(formData.application_type || '').toLowerCase() === 'renewal';
  const MIN_PAID_MONTHS_FOR_RENEWAL = 6;

  useEffect(() => {
    const principal = Number(formData.loan_amount_numeric || 0);
    const term = Number(formData.loan_term_months || 0);

    if (!principal || !term || principal > 20000 || (term !== 6 && term !== 12)) {
      setFormData((prev) => ({ ...prev, monthly_amortization: '', total_interest: '' }));
      setAmortizationSchedule([]);
      setBreakdownDetails(null);
      setInterestRatePercent(null);
      setInterestRateStatus('idle');
      return;
    }

    let cancelled = false;
    setInterestRatePercent(null);
    setInterestRateStatus('loading');

    const applyBackendBreakdown = (result, rows) => {
      if (cancelled) return;
      let balance = Number(principal);
      const schedule = rows.map((row, index) => {
        const principalPaid = Number(row.principal_component || 0);
        const interestPaid = Number(row.interest_component || 0);
        const totalPayment = Number(row.expected_amount || principalPaid + interestPaid);
        const startingBalance = balance;
        balance = Math.max(0, balance - principalPaid);
        if (index === rows.length - 1 && Math.abs(balance) < 0.01) balance = 0;
        return {
          month: row.installment_no ?? index + 1,
          startingBalance,
          principalPaid,
          interestPaid,
          totalPayment,
          remainingBalance: balance,
        };
      });

      const data = result?.data || result;
      const rate = Number(data?.interest_rate_percent);
      if (Number.isFinite(rate) && rate > 0) {
        setInterestRatePercent(rate);
        setInterestRateStatus('ready');
      } else {
        setInterestRateStatus('error');
      }
      const deductions = data?.deductions || {};
      setAmortizationSchedule(schedule);
      setBreakdownDetails({
        service_fee: Number(deductions.service_fee || 0),
        cbu_deduction: Number(deductions.cbu_deduction || 0),
        insurance_fee: Number(deductions.insurance_fee || 0),
        notarial_fee: Number(deductions.notarial_fee || 0),
        total_deductions: Number(data.total_deductions || 0),
        net_proceeds: Number(data.net_proceeds || 0),
      });
      setFormData((prev) => ({
        ...prev,
        monthly_amortization: String(Number(data.monthly_amortization || 0)),
        total_interest: Number(data.total_interest || 0).toFixed(2),
      }));
    };

    (async () => {
      try {
        const payload = buildEmergencyPayload({
          loan_amount_numeric: principal,
          loan_term_months: term,
          payment_start_date: formData.payment_start_date || null,
        });
        const result = await computeLoan(payload);
        if (cancelled) return;
        const rows = result?.monthly_breakdown || result?.data?.monthly_breakdown || [];
        if (Array.isArray(rows) && rows.length === term) {
          applyBackendBreakdown(result, rows);
          return;
        }
        throw new Error('Empty or mismatched breakdown from compute service.');
      } catch {
        if (cancelled) return;
        // Do not fall back to hardcoded rates — leaving a stale preview
        // would silently disagree with BOD-configured policy.
        setAmortizationSchedule([]);
        setBreakdownDetails(null);
        setInterestRatePercent(null);
        setInterestRateStatus('error');
        setFormData((prev) => ({ ...prev, monthly_amortization: '', total_interest: '' }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [formData.loan_amount_numeric, formData.loan_term_months, formData.payment_start_date]);

  const classifyRisk = (rawStressPct) => classifyStress(rawStressPct);

  useEffect(() => {
    if (!isRenewal) {
      setExistingLoan(null);
      setRenewalError('');
      return;
    }

    let isMounted = true;
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          if (isMounted) setRenewalError('Please sign in to apply for renewal.');
          return;
        }

        const account = await resolveAccountFromSessionUser(user);
        const memberId = account?.user_id || account?.auth_user_id || user.id;

        const { data: loanRows, error } = await supabase
          .from('loans')
          .select('control_number, principal_amount, loan_amount, monthly_amortization, term, application_date, loan_status, member_id')
          .eq('member_id', memberId)
          .order('application_date', { ascending: false });

        if (!isMounted) return;
        if (error) {
          setRenewalError(error.message);
          return;
        }

        if (!loanRows || loanRows.length === 0) {
          setExistingLoan(null);
          setRenewalError('No existing loan found. Renewal is not available.');
          return;
        }

        const controlNumbers = loanRows.map((l) => l.control_number).filter(Boolean);
        let paymentsByLoan = {};

        if (controlNumbers.length) {
          const { data: payments, error: payErr } = await supabase
            .from('loan_payments')
            .select('loan_id, amount_paid, confirmation_status')
            .in('loan_id', controlNumbers);

          if (payErr) {
            setRenewalError(payErr.message);
            return;
          }

          const confirmedStatuses = new Set(['validated', 'confirmed', 'bookkeeper_confirmed', 'approved']);
          (payments || []).forEach((p) => {
            const status = String(p.confirmation_status || 'confirmed').toLowerCase();
            if (!confirmedStatuses.has(status)) return;
            const key = String(p.loan_id);
            paymentsByLoan[key] = (paymentsByLoan[key] || 0) + Number(p.amount_paid || 0);
          });
        }

        const enriched = loanRows.map((l) => {
          const principal = Number(l.principal_amount || l.loan_amount || 0);
          const paid = Number(paymentsByLoan[String(l.control_number)] || 0);
          const remaining = Math.max(principal - paid, 0);
          return { ...l, principal, paid, remaining };
        });

        const active = enriched.find((l) => l.remaining > 0);
        if (!active) {
          setExistingLoan(null);
          setRenewalError('No existing active loan found. Renewal is not available.');
          return;
        }

        const start = new Date(active.application_date);
        const now = new Date();
        const monthsElapsed = (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth());
        const monthly = Number(active.monthly_amortization || 0);
        const monthsPaidByPayments = monthly > 0 ? Math.floor(Number(active.paid || 0) / monthly) : 0;
        const paidMonths = Math.max(monthsElapsed, monthsPaidByPayments);

        setExistingLoan({
          controlNumber: active.control_number,
          loanAmount: active.principal,
          remainingBalance: active.remaining,
          monthlyAmortization: monthly,
          term: Number(active.term || 0),
          applicationDate: active.application_date,
          paidMonths,
        });
        setRenewalError('');
      } catch (err) {
        if (isMounted) setRenewalError(err.message || 'Unable to verify existing loan.');
      }
    })();

    return () => { isMounted = false; };
  }, [isRenewal]);

  // Real override: the Bookkeeper approved an early renewal for this loan.
  // Unlike the simulation it does NOT pretend any payments were made, so the
  // existing balance is still deducted in full (see simulatedRemainingBalance).
  const renewalOverrideApproved = Boolean(eligibility?.override_applied);
  const sixMonthsPaid = renewalOverrideApproved || sixMonthOverride || (existingLoan?.paidMonths ?? 0) >= MIN_PAID_MONTHS_FOR_RENEWAL;
  const simulatedRemainingBalance = (() => {
    const balance = Number(existingLoan?.remainingBalance || 0);
    const monthly = Number(existingLoan?.monthlyAmortization || 0);
    if (!sixMonthOverride || monthly <= 0) return balance;
    return Math.max(balance - (monthly * MIN_PAID_MONTHS_FOR_RENEWAL), 0);
  })();

  const evaluateLoan = () => {
    const principal = Number(formData.loan_amount_numeric || 0);
    const netPay = Number(formData.latest_net_pay || 0);
    const shareCapital = Number(formData.share_capital || 0);
    const memberClass = String(formData.member_class || '').toUpperCase();
    const term = Number(formData.loan_term_months || 0);

    if (!principal || !netPay || !shareCapital || !term) {
      setCalcResult({ error: 'Please complete Loan Amount, Term, Share Capital, and Latest Net Pay.' });
      return;
    }

    if (isRenewal && !existingLoan) {
      setCalcResult({ error: 'Renewal requires an existing active loan and verification.' });
      return;
    }

    // Block evaluation until the live MIGS label resolves.
    if (!memberClass) {
      setCalcResult({
        error: migsLabelStatus === 'loading'
          ? 'Loading your official MIGS classification…'
          : migsLabelStatus === 'unscored'
            ? 'Your MIGS classification has not been finalized yet. Please ask the Bookkeeper to run "Compute All MIGS" before applying.'
            : 'Unable to load your MIGS classification. Please refresh, or contact the Bookkeeper.',
      });
      return;
    }

    const multiplier = Number(migsLabel?.loan_multiplier) || (memberClass === 'MIGS' ? 5 : 3);
    const existingBalance = isRenewal ? Number(simulatedRemainingBalance || 0) : 0;
    const maxAllowed = (shareCapital * multiplier) - existingBalance;
    const eligible = principal <= maxAllowed;
    const loanCapacity = isRenewal
      ? Math.max(((shareCapital * multiplier) + existingBalance) / 2, 0)
      : Math.max(shareCapital * multiplier, 0);

    const monthlyPayment = Number(formData.monthly_amortization || 0); // Rely on backend for amortization
    const stress = netPay > 0 ? (monthlyPayment / netPay) * 100 : 0;
    const eligibilityPass = monthlyPayment < netPay * 0.40;

    setCalcResult({
      eligible,
      maxAllowed,
      multiplier,
      memberClass,
      monthlyPayment,
      stressIndex: stress,
      stressIndexOverCap: stress > STRESS_INDEX_CEILING,
      risk: classifyRisk(stress),
      netProceeds: 0,
      existingBalance,
      isRenewal,
      loanCapacity,
      takeHomePay: netPay,
      takeHomeThreshold: netPay * 0.40,
      eligibilityPass,
    });
  };

  useEffect(() => {
    const principal = Number(formData.loan_amount_numeric || 0);
    const netPay = Number(formData.latest_net_pay || 0);
    const shareCapital = Number(formData.share_capital || 0);
    const term = Number(formData.loan_term_months || 0);
    if (!principal || !netPay || !shareCapital || !term) {
      setCalcResult(null);
      return;
    }

    evaluateLoan();
  }, [formData.loan_amount_numeric, formData.latest_net_pay, formData.share_capital, formData.member_class, formData.loan_term_months, isRenewal, existingLoan]);

  // Monthly payment for every amount/term choice, from the same backend the form uses
  // (rates are BOD-configured, so they are never hardcoded here).
  const [optionQuotes, setOptionQuotes] = useState([]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const combos = EMERGENCY_LOAN_AMOUNT_OPTIONS.flatMap((amount) => TERM_OPTIONS.map((term) => ({ amount: Number(amount), term })));
      const quotes = await Promise.all(combos.map(async ({ amount, term }) => {
        try {
          const result = await computeLoan(buildEmergencyPayload({ loan_amount_numeric: amount, loan_term_months: term, payment_start_date: null }));
          const monthly = Number((result?.data || result)?.monthly_amortization || 0);
          return monthly > 0 ? { amount, term, monthly } : null;
        } catch (_err) {
          return null;
        }
      }));
      if (!cancelled) setOptionQuotes(quotes.filter(Boolean));
    })();
    return () => { cancelled = true; };
  }, []);

  const loanAmountCapacityReady = Number(formData.share_capital) > 0
    && Boolean(migsLabel)
    && (!isRenewal || Boolean(existingLoan));
  const recommendationCapacity = (() => {
    const shareCapital = Number(formData.share_capital || 0);
    if (!shareCapital || !migsLabel || (isRenewal && !existingLoan)) return 0;
    const multiplier = Number(migsLabel.loan_multiplier) || 3;
    return isRenewal
      ? ((shareCapital * multiplier) + Number(simulatedRemainingBalance || 0)) / 2
      : shareCapital * multiplier;
  })();
  const loanAmountCapacity = Math.floor(Math.min(20000, Math.max(recommendationCapacity, 0)));

  useEffect(() => {
    const principal = Number(formData.loan_amount_numeric || 0);
    if (loanAmountCapacityReady && principal > loanAmountCapacity) {
      setFormData((prev) => ({ ...prev, loan_amount_numeric: '' }));
    }
  }, [formData.loan_amount_numeric, loanAmountCapacity, loanAmountCapacityReady]);

  const loanRecommendation = recommendFromOptions({
    candidates: optionQuotes,
    netPay: Number(formData.latest_net_pay || 0),
    capacity: loanAmountCapacity,
  });

  const applyRecommendation = () => {
    const rec = loanRecommendation?.recommended;
    if (!rec) return;
    setFormData((prev) => ({
      ...prev,
      loan_amount_numeric: String(rec.amount),
      loan_term_months: String(rec.term),
    }));
  };

  const exceedsCeiling = calcResult && !calcResult.error && !calcResult.eligible;
  const renewalBlocked = isRenewal && (!existingLoan || !sixMonthsPaid);
  const eligibilityFailed = calcResult && !calcResult.error && calcResult.eligibilityPass === false;
  const actualMonthlyAmortization = Number(formData.monthly_amortization || 0) || 0;
  const hasComputedAmortization = actualMonthlyAmortization > 0;
  const actualNetPay = Number(formData.latest_net_pay || 0);
  const actualStressIndex = actualNetPay > 0 ? (actualMonthlyAmortization / actualNetPay) * 100 : 0;
  const stressIndexExceeded = actualNetPay > 0 && actualMonthlyAmortization > 0 && actualStressIndex > STRESS_INDEX_CEILING;
  const submissionBlockMessage =
    stressIndexExceeded ? 'Monthly amortization exceeds latest net pay.' :
    exceedsCeiling ? 'Loan amount exceeds the allowed debt ceiling.' :
    renewalBlocked ? 'Renewal requires an existing active loan with at least 6 paid months.' :
    eligibilityFailed ? 'Monthly amortization must be below 40% of take-home pay.' : '';

  const formatCurrency = (value) => {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return '—';
    return numeric.toLocaleString('en-PH', {
      style: 'currency',
      currency: 'PHP',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    const normalizedValue = name === 'tin_no' ? formatTinNumber(value) : value;
    setFormData((prev) => {
      if (name === 'loan_amount_numeric' && value !== '' && loanAmountCapacityReady) {
        const amount = Number(value);
        if (Number.isFinite(amount) && amount > loanAmountCapacity) {
          return { ...prev, loan_amount_numeric: String(loanAmountCapacity) };
        }
      }

      if (name === 'civil_status' && String(value || '').trim().toLowerCase() !== 'married') {
        return {
          ...prev,
          civil_status: value,
          spouse_name: '',
          spouse_occupation: '',
        };
      }

      return { ...prev, [name]: normalizedValue };
    });
  };

  const isMarriedCivilStatus = String(formData.civil_status || '').trim().toLowerCase() === 'married';

  const handlePrintPdf = async ({ download = false } = {}) => {
    setPrinting(true);

    try {
      const response = await fetch(`${API_BASE_URL}/api/loans/emergency/print-pdf`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/pdf',
        },
        body: JSON.stringify(formData),
      });

      if (!response.ok) {
        const errorBody = await response.json().catch(() => ({}));
        throw new Error(errorBody?.detail || errorBody?.message || 'Unable to generate the emergency loan PDF.');
      }

      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);

      if (download) {
        // Mobile "Download PDF": save the file instead of opening a preview tab.
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = 'EMERGENCY_LOAN_FILLED.pdf';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } else {
        const previewWindow = window.open(objectUrl, PDF_PREVIEW_WINDOW_NAME);

        if (previewWindow) {
          previewWindow.focus();
        }
      }

      setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
    } catch (error) {
      addNotification(`Print error: ${error.message}`, 'error');
    } finally {
      setPrinting(false);
    }
  };

  useEffect(() => {
    let isMounted = true;

    const loadPrefill = async () => {
      try {
        const { userEmail, profile } = await fetchLoanPrefill();
        if (!isMounted) return;

        if (!profile) {
          setFormData((prev) => ({ ...prev, user_email: userEmail || prev.user_email }));
          return;
        }

        setFormData((prev) => {
          const tinValue = profile.tin_number ?? profile.tin_no ?? prev.tin_no;
          const tinFormatted = formatTinNumber(tinValue);

          return {
          ...prev,
          user_email: userEmail || prev.user_email,
          surname: profile.surname ?? profile.last_name ?? prev.surname,
          first_name: profile.first_name ?? prev.first_name,
          middle_name: profile.middle_name ?? profile.middle_initial ?? prev.middle_name,
          // contact_number is bigint in personal_data_sheet, so it arrives as a
          // JS number; the PDF endpoint's Pydantic model types it str | None and
          // 422s on an int. Coerce like age/share_capital below.
          contact_no: (profile.contact_number ?? profile.contact_no)?.toString() ?? prev.contact_no,
          residence_address: profile.permanent_address ?? profile.residence_address ?? prev.residence_address,
          date_of_birth: profile.date_of_birth ?? prev.date_of_birth,
          age: profile.age?.toString() ?? prev.age,
          civil_status: profile.civil_status ?? prev.civil_status,
          gender: profile.gender ?? prev.gender,
          tin_no: tinFormatted,
          borrower_id_type: tinValue ? 'TIN' : prev.borrower_id_type,
          borrower_id_number: tinFormatted || prev.borrower_id_number,
          gsis_sss_no: profile.gsis_sss_no ?? prev.gsis_sss_no,
          employer_name: profile.employer_name ?? profile.occupation ?? prev.employer_name,
          office_address: profile.office_address ?? prev.office_address,
          spouse_name: profile.spouse_name ?? prev.spouse_name,
          spouse_occupation: profile.spouse_occupation ?? prev.spouse_occupation,
          latest_net_pay: (profile.latest_net_pay)?.toString() ?? prev.latest_net_pay,
          share_capital: profile.share_capital?.toString() ?? prev.share_capital,
          member_class: profile.member_class ?? profile.class ?? prev.member_class,
          };
        });
      } catch (_err) {
        // Prefill is optional; form remains manually fillable on failure.
      }
    };

    loadPrefill();

    // Resolve the current member's id for the MIGS label hook.
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user || !isMounted) return;
        const account = await resolveAccountFromSessionUser(user);
        const id = account?.user_id || account?.auth_user_id || user.id;
        if (isMounted && id) setBorrowerMemberId(id);
      } catch {
        // Capacity calc blocks until label loads.
      }
    })();

    return () => {
      isMounted = false;
    };
  }, []);

  // Editing a loan the Manager sent back for revision: pull the loan's own
  // fields (amount/term/purpose/etc.) to prefill on top of the profile
  // prefill above, which only covers member-profile fields.
  useEffect(() => {
    if (!isRevisionEdit) return;
    let isMounted = true;
    (async () => {
      try {
        const loanRow = await fetchLoanForRevisionEdit(editControlNumber);
        if (!isMounted || !loanRow) return;
        setFormData((prev) => ({
          ...prev,
          control_no: loanRow.control_number || prev.control_no,
          application_type: loanRow.application_type || prev.application_type,
          loan_amount_numeric: loanRow.loan_amount != null ? String(loanRow.loan_amount) : prev.loan_amount_numeric,
          loan_term_months: loanRow.term != null ? String(loanRow.term) : prev.loan_term_months,
          loan_purpose: loanRow.loan_purpose || prev.loan_purpose,
          monthly_amortization: loanRow.monthly_amortization != null ? String(loanRow.monthly_amortization) : prev.monthly_amortization,
          source_of_income: loanRow.source_of_income || prev.source_of_income,
          payment_start_date: loanRow.payment_start_date || prev.payment_start_date,
        }));
        setRevisionRemarks(
          loanRow.raw_payload?.optionalFields?.loan_revision_details?.remarks
            || loanRow.raw_payload?.optionalFields?.manager_review_details?.remarks
            || ''
        );
      } catch (err) {
        addNotification(err.message || 'Unable to load your loan application for editing.', 'error');
      }
    })();
    return () => {
      isMounted = false;
    };
  }, [isRevisionEdit, editControlNumber]);

  // Sync the local member_class once the official MIGS label resolves.
  useEffect(() => {
    if (!migsLabel) return;
    const next = String(migsLabel.label || '').toUpperCase().startsWith('MIGS') ? 'MIGS' : 'NON-MIGS';
    setFormData((prev) => (prev.member_class === next ? prev : { ...prev, member_class: next }));
  }, [migsLabel]);

  // Auto-fill loan_amount_words when loan_amount_numeric changes
  useEffect(() => {
    if (formData.loan_amount_numeric) {
      const words = numberToWords(formData.loan_amount_numeric);
      setFormData((prev) => ({
        ...prev,
        loan_amount_words: words.charAt(0).toUpperCase() + words.slice(1),
      }));
    } else {
      setFormData((prev) => ({ ...prev, loan_amount_words: '' }));
    }
  }, [formData.loan_amount_numeric]);

  const validateMobileStep = (step) => {
    const fields = formRef.current?.querySelectorAll(`[data-mobile-step="${step}"] input, [data-mobile-step="${step}"] select, [data-mobile-step="${step}"] textarea`) || [];
    const invalidField = Array.from(fields).find((field) => !field.checkValidity());
    if (!invalidField) return true;
    invalidField.reportValidity();
    return false;
  };

  const validateAllMobileSteps = () => {
    for (let step = 0; step < mobileSteps.length - 1; step += 1) {
      if (!validateMobileStep(step)) {
        setMobileStep(step);
        return false;
      }
    }
    return true;
  };

  const goToNextMobileStep = () => {
    if (validateMobileStep(mobileStep)) setMobileStep((step) => Math.min(step + 1, mobileSteps.length - 1));
  };

  // Tapping a step circle jumps directly to that step — going back is always
  // fine, but jumping ahead has to pass through the same required-field
  // check as Next, one step at a time, so you can't skip a section with
  // missing answers. Lands on the first step that actually needs attention.
  const handleMobileStepChange = (targetStep) => {
    if (targetStep <= mobileStep) {
      setMobileStep(targetStep);
      return;
    }
    for (let step = mobileStep; step < targetStep; step += 1) {
      if (!validateMobileStep(step)) {
        setMobileStep(step);
        return;
      }
    }
    setMobileStep(targetStep);
  };

  const handleSubmit = (e) => {
    e.preventDefault();

    if (window.matchMedia('(max-width: 767px)').matches && mobileStep < mobileSteps.length - 1) {
      goToNextMobileStep();
      return;
    }
    if (window.matchMedia('(max-width: 767px)').matches && !validateAllMobileSteps()) return;
    
    const principal = Number(formData.loan_amount_numeric || 0);
    if (principal > 20000) {
      addNotification('Emergency loan maximum amount is 20,000.', 'error');
      return;
    }
    if (!loanAmountCapacityReady) {
      addNotification('Unable to verify your share-capital loan limit. Please wait for your loan details to load and try again.', 'error');
      return;
    }
    if (principal > loanAmountCapacity) {
      addNotification('Loan amount exceeds your share-capital limit. Please lower the amount.', 'error');
      return;
    }

    if (submissionBlockMessage) {
      addNotification(submissionBlockMessage, 'error');
      return;
    }

    // Amortization schedule is kept in sync by the compute-loan effect above,
    // which reads live BOD-configured policy values. Nothing to recompute here.

    setShowSummary(true);
  };

  const handleConfirmSubmit = async () => {
    setLoading(true);
    try {
      if (isRevisionEdit) {
        await resubmitLoanRevision(editControlNumber, {
          loan_amount: formData.loan_amount_numeric,
          principal_amount: formData.loan_amount_numeric,
          term: formData.loan_term_months,
          total_interest: formData.total_interest || null,
          loan_amount_words: formData.loan_amount_words || null,
          loan_purpose: formData.loan_purpose || null,
          monthly_amortization: formData.monthly_amortization || null,
          source_of_income: formData.source_of_income || null,
          latest_net_pay: formData.latest_net_pay || null,
          share_capital: formData.share_capital || null,
          payment_start_date: formData.payment_start_date || null,
          emergency_reason: formData.loan_purpose || null,
        });
        setSubmittedOpen(true);
        setLoading(false);
        setShowSummary(false);
        return;
      }

      await submitUnifiedLoan({
        loanTypeCode: 'EMERGENCY',
        controlNumber: formData.control_no,
        applicationStatus: 'pending',
        applicationType: formData.application_type,
        loanStatus: 'pending',
        applicationDate: formData.date_applied,
        loanAmount: formData.loan_amount_numeric,
        principalAmount: formData.loan_amount_numeric,
        term: formData.loan_term_months,
        optionalFields: {
          total_interest: formData.total_interest || null,
          loan_amount_words: formData.loan_amount_words || null,
          loan_purpose: formData.loan_purpose || null,
          monthly_amortization: formData.monthly_amortization || null,
          source_of_income: formData.source_of_income || null,
          latest_net_pay: formData.latest_net_pay || null,
          share_capital: formData.share_capital || null,
          payment_start_date: formData.payment_start_date || null,
          emergency_reason: formData.loan_purpose || null,
          emergency_notes: null,
        },
      });

      setSubmittedOpen(true);
    } catch (err) {
      console.error('Emergency Loan Submission Error:', err);
      addNotification('Submission error: ' + (err.message || JSON.stringify(err)), 'error');
    } finally {
      setLoading(false);
      setShowSummary(false);
    }
  };

  return (
    <div className="flex flex-col min-h-screen bg-gray-100 pb-44">
      <header className="w-full bg-[#E9F7DE] min-h-20 shadow-lg flex px-4 py-3 sm:px-6">
        <div className="flex w-full flex-col items-start justify-between gap-3 sm:flex-row sm:items-center sm:gap-4">
          <div className="flex min-w-0 flex-row items-center gap-3 sm:gap-4">
          <img src="/img/ttmpc logo.png" alt="Logo" className="h-12 w-auto" />
          <div className="min-w-0 flex flex-col">
            <h1 className="break-words text-xs font-bold text-primary-deep sm:text-sm">Tubungan Teacher's Multi-Purpose Cooperative</h1>
            <p className="text-[#A0D284] text-xs">Loan Application Kiosk</p>
          </div>
          </div>
          <button
            type="button"
            onClick={() => navigate('/member-apply-loans')}
            className="w-full rounded-lg bg-white px-4 py-2 text-xs font-bold text-member-green shadow-sm border border-[#D5EDB9] hover:bg-[#F4FBF0] sm:w-auto"
          >
            Back to Member Portal
          </button>
        </div>
      </header>

      <LoanSubmittedDialog
        open={submittedOpen}
        message={isRevisionEdit
          ? 'Your revised Emergency loan application was resubmitted. The Bookkeeper will review it again.'
          : 'Your Emergency loan application was submitted. You can follow its progress under My Loans.'}
        onContinue={() => navigate('/member-dashboard')}
      />

      {isRevisionEdit && (
        <div role="alert" className="mx-3 mt-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 sm:mx-4">
          <p className="text-xs font-bold uppercase tracking-wide text-amber-800">Manager's requested changes</p>
          <p className="mt-1 whitespace-pre-wrap font-semibold">
            {revisionRemarks || 'Please review your application and resubmit after making the needed changes.'}
          </p>
        </div>
      )}

      <form ref={formRef} noValidate={window.matchMedia('(max-width: 767px)').matches} onSubmit={handleSubmit} className="px-3 sm:px-4">
        <section className="grid gap-6 px-3 sm:gap-8 sm:px-4">
          <h1 className="mt-8 text-center text-xl font-bold text-primary sm:mt-12 sm:text-2xl">EMERGENCY LOAN APPLICATION</h1>
          {/* Mobile-only: download the form as a PDF (includes what is entered so far). */}
          <button
            type="button"
            onClick={() => handlePrintPdf({ download: true })}
            disabled={printing || loading || pdfNotReady}
            className="md:hidden -mt-2 mx-auto flex w-full max-w-6xl items-center justify-center gap-2 rounded border border-primary bg-white px-4 py-2.5 text-sm font-bold text-primary-deep transition-colors hover:bg-[#E9F7DE] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download size={16} aria-hidden="true" />
            {printing ? 'Preparing PDF...' : 'Download PDF'}
          </button>
          <div className="max-w-6xl mx-auto w-full">
            <div className="bg-[#EEF6F1] rounded-xl p-3 border-2 border-primary flex flex-col items-start justify-between gap-4 sm:p-4 md:flex-row md:items-center md:gap-6">
              <div className="flex flex-wrap gap-4 sm:gap-8">
                <label
                  className={`flex items-center space-x-2 ${canApplyNew ? 'cursor-pointer' : 'cursor-not-allowed opacity-50 grayscale'}`}
                  title={canApplyNew ? '' : (eligibility?.reason || 'Active loan on record — new applications are disabled.')}
                >
                  <input type="radio" name="application_type" value="New" checked={formData.application_type === 'New'} onChange={handleChange} disabled={!canApplyNew} className="h-4 w-4 accent-primary disabled:cursor-not-allowed" />
                  <span className="text-sm font-semibold text-gray-700">New</span>
                </label>
                <label
                  className={`flex items-center space-x-2 ${canRenew ? 'cursor-pointer' : 'cursor-not-allowed opacity-50 grayscale'}`}
                  title={canRenew ? '' : (eligibility?.reason || 'Renewal requires 6 recorded monthly payments.')}
                >
                  <input type="radio" name="application_type" value="Renewal" checked={formData.application_type === 'Renewal'} onChange={handleChange} disabled={!canRenew} className="h-4 w-4 accent-primary disabled:cursor-not-allowed" />
                  <span className="text-sm font-semibold text-gray-700">Renewal</span>
                </label>
                {eligibility?.simulation_active && (
                  <span className="inline-flex items-center px-2 py-0.5 text-[10px] font-bold rounded bg-amber-100 text-amber-800 border border-amber-300">SIMULATION MODE</span>
                )}
              </div>
              <div className="flex flex-wrap gap-4">
                <div>
                  <label className="block text-[10px] uppercase font-bold text-gray-500">Control No.</label>
                  <input type="text" name="control_no" value={formData.control_no} readOnly className="border border-gray-300 rounded px-2.5 py-1 text-xs w-full sm:w-40 bg-gray-100 cursor-not-allowed" />
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-bold text-gray-500">Date Applied</label>
                  <input type="date" name="date_applied" value={formData.date_applied} onChange={handleChange} className="border border-gray-300 rounded px-2.5 py-1 text-xs w-full sm:w-40" />
                </div>
              </div>
            </div>
          </div>
        </section>

        <div data-mobile-step="0" className={`${mobileStep === 0 ? 'block' : 'hidden'} mobile-step-transition md:block mt-10 bg-white rounded-lg shadow-md overflow-hidden max-w-6xl mx-auto w-full`}>
          <div className={sectionHeader}><span className="bg-white text-primary-deep rounded-full w-6 h-6 flex items-center justify-center text-sm">1</span> BORROWER'S INFORMATION</div>
          <div className="p-4 sm:p-6 lg:p-8 grid grid-cols-1 md:grid-cols-3 gap-y-8 gap-x-6 md:gap-6">
            <div><label className={labelStyles}>Surname *</label><input name="surname" value={formData.surname} readOnly className={readOnlyInputStyles} required /></div>
            <div><label className={labelStyles}>First Name *</label><input name="first_name" value={formData.first_name} readOnly className={readOnlyInputStyles} required /></div>
            <div><label className={labelStyles}>Middle Name</label><input name="middle_name" value={formData.middle_name} readOnly className={readOnlyInputStyles} /></div>
            <div><label className={labelStyles}>Contact No. *</label><input name="contact_no" value={formData.contact_no} readOnly className={readOnlyInputStyles} required /></div>
            <div><label className={labelStyles}>Latest Net Pay *</label><input type="text" name="latest_net_pay" value={formatWithCommas(formData.latest_net_pay)} readOnly className={readOnlyInputStyles} required /></div>
            <div><label className={labelStyles}>Share Capital *</label><input type="text" name="share_capital" value={formatWithCommas(formData.share_capital)} readOnly className={readOnlyInputStyles} required /></div>
            <div className="md:col-span-3"><label className={labelStyles}>Residence Address *</label><input name="residence_address" value={formData.residence_address} readOnly className={readOnlyInputStyles} required /></div>
            <div><label className={labelStyles}>Date of Birth *</label><input type="date" name="date_of_birth" value={formData.date_of_birth} readOnly className={readOnlyInputStyles} required /></div>
            <div><label className={labelStyles}>Age *</label><input type="number" name="age" value={formData.age} readOnly className={readOnlyInputStyles} required /></div>
            <div><label className={labelStyles}>Civil Status *</label><input name="civil_status" value={formData.civil_status} readOnly className={readOnlyInputStyles} required /></div>
            <div><label className={labelStyles}>Gender *</label><input name="gender" value={formData.gender} readOnly className={readOnlyInputStyles} required /></div>
            <div><label className={labelStyles}>TIN No. *</label><input name="tin_no" value={formData.tin_no} readOnly inputMode="numeric" maxLength={TIN_FORMATTED_MAX_LENGTH} placeholder="123-456-789-000" className={readOnlyInputStyles} required /></div>
            <div><label className={labelStyles}>GSIS/SSS No. *</label><input name="gsis_sss_no" value={formData.gsis_sss_no} readOnly className={readOnlyInputStyles} required /></div>
            <div><label className={labelStyles}>Employer Name *</label><input name="employer_name" value={formData.employer_name} readOnly className={readOnlyInputStyles} required /></div>
            <div><label className={labelStyles}>Office Address *</label><input name="office_address" value={formData.office_address} onChange={handleChange} className={inputStyles} required /></div>
            {isMarriedCivilStatus ? (
              <>
                <div><label className={labelStyles}>Spouse Name *</label><input name="spouse_name" value={formData.spouse_name} readOnly className={readOnlyInputStyles} required /></div>
                <div><label className={labelStyles}>Spouse Occupation *</label><input name="spouse_occupation" value={formData.spouse_occupation} readOnly className={readOnlyInputStyles} required /></div>
              </>
            ) : null}
          </div>
        </div>

       {/* Section 2: LOAN AGREEMENT */}
        <div data-mobile-step="1" className={`${mobileStep === 1 ? 'block' : 'hidden'} mobile-step-transition md:block mt-8 bg-white rounded-lg shadow-md overflow-hidden max-w-6xl mx-auto w-full`}>
          <div className={sectionHeader}>
            <span className="bg-white text-primary-deep rounded-full w-6 h-6 flex items-center justify-center text-sm">2</span>
            LOAN AGREEMENT
          </div>
          <div className="p-4 sm:p-6 lg:p-8 text-sm text-gray-800">
            {loanRecommendation && (
              <div className="mb-5 rounded-lg border border-[#D8EBD3] bg-[#F3F9F1] px-4 py-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <p className="text-[10px] font-bold text-gray-700 uppercase tracking-wider">Recommended for you</p>
                    {loanRecommendation.recommended ? (
                      <>
                        <p className="text-sm font-semibold text-gray-900">
                          {formatCurrency(loanRecommendation.recommended.amount)} over {loanRecommendation.recommended.term} months
                        </p>
                        <p className="text-xs text-gray-700">
                          {formatCurrency(loanRecommendation.recommended.monthly)}/month, about {loanRecommendation.recommended.stressPct.toFixed(0)}% of your net pay
                        </p>
                        <button
                          type="button"
                          onClick={applyRecommendation}
                          className="mt-2 rounded-md bg-primary-deep px-3 py-1 text-xs font-semibold text-white hover:opacity-90"
                        >
                          Use this
                        </button>
                      </>
                    ) : (
                      <p className="text-xs text-gray-700">No amount and term keeps your payment within {RECOMMENDED_STRESS_PCT}% of your net pay.</p>
                    )}
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-gray-700 uppercase tracking-wider">Maximum you can apply for</p>
                    {loanRecommendation.maximum ? (
                      <>
                        <p className="text-sm font-semibold text-gray-900">{formatCurrency(loanRecommendation.maximum.amount)}</p>
                        <p className="text-xs text-gray-700">at {loanRecommendation.maximum.term} months{loanRecommendation.maximum.term < TERM_OPTIONS[TERM_OPTIONS.length - 1] ? ' or longer' : ''}</p>
                      </>
                    ) : (
                      <p className="text-xs text-gray-700">No amount and term fits within {STRESS_INDEX_CEILING}% of your net pay.</p>
                    )}
                  </div>
                </div>
                <p className="mt-2 text-[11px] text-gray-700">
                  The recommendation keeps your payment at or below {RECOMMENDED_STRESS_PCT}% of your net pay. You may still choose any amount up to the maximum.
                </p>
              </div>
            )}

            <div className="leading-relaxed sm:leading-[3.5rem]">
              I hereby apply for a loan in the amount of
              <input
                type="text"
                name="loan_amount_words"
                value={formData.loan_amount_words} 
                readOnly 
                className="border border-gray-300 rounded-md px-3 py-1.5 outline-none bg-gray-100 text-sm transition-all mx-0 my-2 w-full sm:mx-2 sm:my-0 sm:w-[22rem] inline-block align-middle" 
              />
              <div className="inline-flex items-center relative mr-2 align-middle">
                <span className="absolute left-3 text-gray-400 text-xs font-medium">Php</span>
                <input
                  type="number"
                  name="loan_amount_numeric"
                  value={formData.loan_amount_numeric}
                  onChange={handleChange}
                  min="10000"
                  max={loanAmountCapacity}
                  disabled={!loanAmountCapacityReady}
                  step="1"
                  inputMode="numeric"
                  placeholder="Enter amount"
                  aria-label="Loan amount in pesos"
                  title={loanAmountCapacityReady ? `Maximum amount: ${formatCurrency(loanAmountCapacity)}.` : 'Waiting for your share-capital loan limit to load.'}
                  className="border border-gray-300 rounded-md pl-10 pr-3 py-1.5 focus:ring-2 focus:ring-primary outline-none bg-white text-sm transition-all w-full sm:w-40"
                  required
                />
              </div>
              for the purpose of
              <select 
                name="loan_purpose" 
                value={formData.loan_purpose} 
                onChange={handleChange} 
                className="border border-gray-300 rounded-md px-3 py-1.5 focus:ring-2 focus:ring-primary outline-none bg-white text-sm transition-all mx-0 my-2 w-full sm:mx-2 sm:my-0 sm:w-64 inline-block align-middle" 
              >
                <option value="">Select Purpose</option>
                <option value="Emergency Needs">Emergency Needs</option>
                <option value="Medical Expenses">Medical Expenses</option>
                <option value="Family & Household Needs">Family & Household Needs</option>
                <option value="Education">Education</option>
                <option value="Livelihood/Business">Livelihood/Business</option>
                <option value="Financial Obligations">Financial Obligations</option>
                <option value="Personal Needs">Personal Needs</option>
                <option value="Others">Others</option>
              </select>
              {formData.loan_purpose === 'Others' && (
                <input 
                  type="text" 
                  name="loan_purpose_other" 
                  value={formData.loan_purpose_other} 
                  onChange={handleChange} 
                  placeholder="Please specify..."
                  className="border border-gray-300 rounded-md px-3 py-1.5 focus:ring-2 focus:ring-primary outline-none bg-white text-sm transition-all mx-0 my-2 w-full sm:mx-2 sm:my-0 sm:w-56 inline-block align-middle" 
                />
              )}
              
              <br className="hidden md:block" />
              
              for a term of
              <select 
                name="loan_term_months" 
                value={formData.loan_term_months} 
                onChange={handleChange} 
                className="border border-gray-300 rounded-md px-3 py-1.5 focus:ring-2 focus:ring-primary outline-none bg-white text-sm transition-all mx-0 my-2 w-full sm:mx-2 sm:my-0 sm:w-32 inline-block align-middle text-gray-600"
              >
                <option value="">Select Term</option>
                {TERM_OPTIONS.map(term => <option key={term} value={term}>{term} months</option>)}
              </select> months
              , which I promise to pay the amount to <strong>Tubungan Teachers' Multi Purpose Cooperative</strong>
              
              <br />
              
              <span className="block mt-2 leading-normal">
                <strong>(TTMPC)</strong> in accordance with the terms and conditions as stipulated in the Promissory Note of which I certify to have read and understood clearly. I bind myself to pay out my monthly salary and/or other benefits the required monthly amortization here on or surrender my ATM to TTMPC.
              </span>
            </div>

          </div>
        </div>

        {/* --- AMORTIZATION SCHEDULE & SUMMARY (MOVED FROM MODAL) --- */}
        {amortizationSchedule.length > 0 && (
          <div data-mobile-step="1" className={`${mobileStep === 1 ? 'block' : 'hidden'} mobile-step-transition md:block mt-8 bg-white rounded-lg shadow-md overflow-hidden max-w-6xl mx-auto w-full`}>
            <div className="bg-green-50 px-6 py-4 border-b border-green-200">
              <h2 className="text-lg font-bold text-green-800">Loan Breakdown & Amortization Schedule</h2>
            </div>
            <div className="p-3 sm:p-6 text-sm text-gray-700">
              {(() => {
                const loanAmount = parseFloat(formData.loan_amount_numeric) || 0;
                // Fees come from the compute service, which reads BOD-configured
                // policy in loan_fee_policies. Never hardcode rates here.
                const serviceFee = Number(breakdownDetails?.service_fee || 0);
                const cbu = Number(breakdownDetails?.cbu_deduction || 0);
                const insurance = Number(breakdownDetails?.insurance_fee || 0);
                const notarial = Number(breakdownDetails?.notarial_fee || 0);
                const netProceeds = breakdownDetails
                  ? Number(breakdownDetails.net_proceeds || 0)
                  : loanAmount - serviceFee - cbu - insurance - notarial;

                return (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6 text-center">
                      <div>
                        <p className="text-xs text-gray-500 uppercase font-semibold">Loan Amount</p>
                        <p className="text-lg font-bold text-gray-900">{formatCurrency(loanAmount)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-gray-500 uppercase font-semibold">Service Fee</p>
                        <p className="text-lg font-bold text-red-600">- {formatCurrency(serviceFee)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-gray-500 uppercase font-semibold">Capital Build-Up</p>
                        <p className="text-lg font-bold text-red-600">- {formatCurrency(cbu)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-gray-500 uppercase font-semibold">Net Proceeds</p>
                        <p className="text-lg font-bold text-green-700">{formatCurrency(netProceeds)}</p>
                      </div>
                    </div>

                    <h3 className="text-sm sm:text-md font-bold text-gray-800 mb-2 sm:mb-3 text-center">{formData.loan_term_months}-Month Amortization Schedule</h3>
                    <div className="overflow-x-auto rounded-lg border border-gray-200 [-webkit-overflow-scrolling:touch]">
                      <table className="min-w-[38rem] w-full text-[10px] sm:min-w-full sm:text-xs">
                        <thead>
                          <tr className="bg-primary-deep text-[9px] uppercase tracking-wide text-white font-extrabold sm:text-[10px] sm:tracking-wider">
                            <th className="px-2 py-3 font-bold text-left sm:px-3 sm:py-4">Month</th>
                            <th className="px-2 py-3 font-bold text-right sm:px-3 sm:py-4">Starting Balance</th>
                            <th className="px-2 py-3 font-bold text-right sm:px-3 sm:py-4">Principal</th>
                            <th className="px-2 py-3 font-bold text-right sm:px-3 sm:py-4">Interest</th>
                            <th className="px-2 py-3 font-bold text-right sm:px-3 sm:py-4">Total Payment</th>
                            <th className="px-2 py-3 font-bold text-right sm:px-3 sm:py-4">Remaining Balance</th>
                          </tr>
                        </thead>
                        <tbody>
                          {amortizationSchedule.map((row) => (
                            <tr key={row.month} className="border-b border-gray-100 hover:bg-gray-50/50 transition-colors">
                              <td className="px-2 py-3 whitespace-nowrap font-medium text-gray-900 sm:px-3 sm:py-4">{row.month}</td>
                              <td className="px-2 py-3 whitespace-nowrap text-right text-gray-600 sm:px-3 sm:py-4">{formatCurrency(row.startingBalance)}</td>
                              <td className="px-2 py-3 whitespace-nowrap text-right text-gray-600 sm:px-3 sm:py-4">{formatCurrency(row.principalPaid)}</td>
                              <td className="px-2 py-3 whitespace-nowrap text-right text-red-600 sm:px-3 sm:py-4">{formatCurrency(row.interestPaid)}</td>
                              <td className="px-2 py-3 whitespace-nowrap text-right font-bold text-gray-900 sm:px-3 sm:py-4">{formatCurrency(row.totalPayment)}</td>
                              <td className="px-2 py-3 whitespace-nowrap text-right font-semibold text-blue-600 sm:px-3 sm:py-4">{formatCurrency(row.remainingBalance)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>
        )}

         <div data-mobile-step="2" className={`${mobileStep === 2 ? 'block' : 'hidden'} mobile-step-transition md:block mt-8 bg-white rounded-lg shadow-md overflow-hidden max-w-6xl mx-auto w-full mb-8`}>
          <div className={sectionHeader}>
            <span className="bg-white text-primary-deep rounded-full w-6 h-6 flex items-center justify-center text-sm">3</span>
            DEED OF ASSIGNMENT
          </div>
          <div className="p-4 sm:p-6 lg:p-8 text-sm text-gray-800">
            <p className="font-bold mb-4 text-gray-900 uppercase tracking-wide">
              KNOW ALL MEN OF THESE PRESENTS:
            </p>

            <div className="space-y-4 leading-relaxed text-gray-800">
              <p className="flex flex-wrap items-center gap-2">
                <span>I,</span>
                <input
                  type="text"
                  name="borrower_name"
                  value={`${formData.first_name} ${formData.middle_name} ${formData.surname}`.trim()}
                  readOnly
                  className="border border-gray-300 rounded-md px-3 py-1.5 outline-none bg-gray-50 text-sm transition-all w-full sm:w-[22rem]"
                />
                <span>of legal age, and an employee of</span>
                <input
                  type="text"
                  name="employer_name"
                  value={formData.employer_name}
                  readOnly
                  className="border border-gray-300 rounded-md px-3 py-1.5 outline-none bg-gray-100 text-sm text-gray-700 transition-all w-full sm:w-[18rem]"
                />
                <span>Tubungan, Iloilo.</span>
              </p>

              <p className="text-justify">
                For and in consideration of my loan with <strong>Tubungan Teachers' Multi Purpose Cooperative (TTMPC)</strong> in the amount of
                <span className="mt-2 flex flex-wrap items-center gap-2 sm:inline-flex sm:mx-2">
                  <input
                    type="text"
                    name="loan_amount_words"
                    value={formData.loan_amount_words}
                    onChange={handleChange}
                    className="border border-gray-300 rounded-md px-3 py-1.5 focus:ring-2 focus:ring-primary outline-none bg-white text-sm transition-all w-full sm:w-52"
                  />
                  <span className="inline-flex items-center relative">
                    <span className="absolute left-3 text-gray-400 text-xs font-medium">Php</span>
                    <input
                      type="text"
                      name="loan_amount_numeric"
                      value={formData.loan_amount_numeric ? Number(formData.loan_amount_numeric).toLocaleString('en-PH', { style: 'decimal', minimumFractionDigits: 0, maximumFractionDigits: 0 }) : ''}
                      readOnly
                      className="border border-gray-300 rounded-md pl-10 pr-3 py-1.5 outline-none bg-gray-100 text-sm transition-all w-full sm:w-32"
                    />
                  </span>
                </span>
                <span className="inline-block mt-2 sm:mt-0"> with interest thereon at the rate of 2% per month, do hereby by these present, ASSIGN, TRANSFER and CONVEY into TTMPC, its successors and assign my salary/benefits corresponding to the amount of my loan inclusive of interest and surcharges.</span>
              </p>
            </div>
          </div>
           <div className="hidden md:flex p-3 sm:p-6 lg:p-8 pt-0 flex-col-reverse gap-3 justify-end sm:flex-row">
            <button type="button" onClick={handlePrintPdf} disabled={printing || loading || pdfNotReady} className="w-full bg-white border border-primary text-primary-deep px-5 py-2 rounded hover:bg-[#EEF6F1] transition-colors text-sm font-semibold disabled:opacity-50 sm:w-auto">
              {printing ? 'Printing...' : 'Print PDF'}
            </button>
            <button type="submit" disabled={loading || printing} className="w-full bg-primary-deep text-white px-5 py-2 rounded hover:bg-member-green transition-colors text-sm font-semibold disabled:opacity-50 sm:w-auto">
              {loading ? 'Processing...' : 'Submit Application'}
            </button>
          </div>
        </div>

        {mobileStep < mobileSteps.length - 1 && (
          <div className="mt-6 max-w-6xl mx-auto w-full md:hidden">
            <button
              type="button"
              onClick={goToNextMobileStep}
              className="w-full rounded bg-primary-deep px-6 py-2.5 text-sm font-bold text-white transition-colors hover:bg-member-green"
            >
              Next: {mobileSteps[mobileStep + 1]?.label}
            </button>
          </div>
        )}

        <div data-mobile-step="3" className={`${mobileStep === 3 ? 'block' : 'hidden'} mobile-step-transition md:hidden mt-8 rounded-lg border border-gray-200 bg-white p-4 shadow-sm`}>
          <h2 className="text-base font-bold text-gray-900">Review your application</h2>
          <p className="mt-1 text-xs text-gray-500">Check each section below before submitting your emergency loan application. Tap Edit to go back and make changes.</p>

          {[
            {
              step: 0,
              title: "Borrower's Information",
              rows: [
                ['Name', `${formData.first_name} ${formData.middle_name} ${formData.surname}`.trim()],
                ['Contact No.', formData.contact_no],
                ['Employer', formData.employer_name],
                ['Civil Status', formData.civil_status],
              ],
            },
            {
              step: 1,
              title: 'Loan Agreement',
              rows: [
                ['Loan Amount', formData.loan_amount_numeric],
                ['Purpose', formData.loan_purpose === 'Others' ? formData.loan_purpose_other : formData.loan_purpose],
                ['Term', formData.loan_term_months ? `${formData.loan_term_months} months` : ''],
              ],
            },
          ].map((section) => {
            const missingCount = formRef.current?.querySelectorAll(`[data-mobile-step="${section.step}"] :invalid`).length || 0;
            return (
              <div key={section.step} className="mt-4 rounded-lg border border-gray-200 overflow-hidden">
                <div className="flex items-center justify-between gap-2 bg-gray-50 px-3 py-2 border-b border-gray-200">
                  <span className="text-xs font-bold uppercase tracking-wide text-gray-500">{section.title}</span>
                  <div className="flex items-center gap-2">
                    {missingCount > 0 && (
                      <span className="text-xs font-bold text-red-600">{missingCount} to fix</span>
                    )}
                    <button
                      type="button"
                      onClick={() => setMobileStep(section.step)}
                      className="-mr-1 rounded px-2 py-1 text-xs font-semibold text-member-green hover:underline"
                    >
                      Edit
                    </button>
                  </div>
                </div>
                <dl className="px-3 py-3 space-y-2 text-sm">
                  {section.rows.map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-3">
                      <dt className="text-gray-500">{label}</dt>
                      <dd className="text-right font-semibold text-gray-900">{value || '—'}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => handlePrintPdf({ download: true })}
            disabled={printing || loading || pdfNotReady}
            className="mt-5 flex w-full items-center justify-center gap-2 rounded border border-primary bg-white px-5 py-2.5 text-sm font-bold text-primary-deep transition-colors hover:bg-[#E9F7DE] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download size={16} aria-hidden="true" />
            {printing ? 'Preparing PDF...' : 'Download PDF'}
          </button>
          <button type="submit" disabled={loading || printing} className="mt-5 w-full rounded bg-primary-deep px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-member-green disabled:opacity-50">
            Continue to confirmation
          </button>
        </div>

        <MobileFormStepper steps={mobileSteps} currentStep={mobileStep} onStepChange={handleMobileStepChange} onNext={goToNextMobileStep} onPrevious={() => setMobileStep((step) => Math.max(step - 1, 0))} />
       
        {showSummary && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
            <div className="w-full max-w-lg rounded-lg bg-white shadow-xl border border-gray-200">
              <div className="flex items-center justify-between px-6 py-4 border-b">
                <h2 className="text-lg font-bold text-gray-800">Loan Application Summary</h2>
                <button
                  type="button"
                  onClick={() => setShowSummary(false)}
                  className="text-gray-400 hover:text-gray-600 text-xl leading-none"
                  aria-label="Close summary"
                >
                  ×
                </button>
              </div>
              <div className="px-6 py-5 text-sm text-gray-700">
                <div className="grid grid-cols-1 gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-gray-500">Loan Amount</span>
                    <span className="font-semibold text-gray-900">{formatCurrency(formData.loan_amount_numeric)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-gray-500">Term</span>
                    <span className="font-semibold text-gray-900">{formData.loan_term_months ? `${formData.loan_term_months} months` : '—'}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-gray-500">Interest Rate</span>
                    <span className="font-semibold text-gray-900">
                      {interestRateStatus === 'ready'
                        ? formatMonthlyInterestRate(interestRatePercent)
                        : interestRateStatus === 'loading'
                          ? 'Loading...'
                          : interestRateStatus === 'error'
                            ? 'Unavailable'
                            : '—'}
                    </span>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-3 px-6 py-4 border-t">
                <button
                  type="button"
                  onClick={() => setShowSummary(false)}
                  className="border border-gray-300 text-gray-700 px-4 py-2 rounded hover:bg-gray-50 font-semibold"
                >
                  Edit Details
                </button>
                <button
                  type="button"
                  onClick={handleConfirmSubmit}
                  disabled={loading}
                  className="bg-primary-deep text-white px-5 py-2 rounded hover:bg-member-green transition-colors font-bold disabled:opacity-50"
                >
                  {loading ? 'Submitting...' : 'Confirm Submit'}
                </button>
              </div>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}

export default Emergency_Loan;
