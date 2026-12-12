import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import LoanSubmittedDialog from '../components/LoanSubmittedDialog';
import { fetchLoanForRevisionEdit, fetchLoanPrefill, insertLoanCollateralRows, resubmitLoanRevision, submitUnifiedLoan } from './loanSubmission';
import { buildConsolidatedPayload, clampTermMonths, computeLoan, formatMonthlyInterestRate } from './loanComputeApi';
import { formatTinNumber, TIN_FORMATTED_MAX_LENGTH } from './tinFormat';
import { supabase } from '../supabaseClient';
import { classifyStress, recommendLoan, RECOMMENDED_STRESS_PCT, STRESS_INDEX_CEILING } from '../utils/stressIndex';
import { resolveAccountFromSessionUser } from '../utils/sessionIdentity';
import { useMigsLabel } from '../hooks/useMigsLabel';
import { useLoanEligibility } from '../hooks/useLoanEligibility';
import { useNotification } from '../contex/NotificationContext';
import { Download, FileImage, Loader2, Upload, ShieldCheck, Trash2, Plus, CheckCircle2, ImagePlus } from 'lucide-react';
import MobileFormStepper from '../components/MobileFormStepper';
import LoanDeductionsCard from '../components/LoanDeductionsCard';
import { formatWithCommas, stripCommas } from '../utils/numberFormat';

// Function to generate control number: CL-YYYYMMDD-XXXX
const generateControlNumber = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const random = String(Math.floor(1000 + Math.random() * 9000)); 
  return `CL-${year}${month}${day}-${random}`;
};
// Function to convert number to words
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

const CONSOLIDATED_LOAN_AMOUNT_OPTIONS = Array.from(
  { length: ((470000 - 10000) / 5000) + 1 },
  (_, index) => String(10000 + (index * 5000))
);

function Consolidated_Loan() {
  const navigate = useNavigate();
  const [submittedOpen, setSubmittedOpen] = useState(false);
  const { addNotification } = useNotification();
  const [searchParams] = useSearchParams();
  const editControlNumber = searchParams.get('editControlNumber') || '';
  const isRevisionEdit = Boolean(editControlNumber);
  const [revisionRemarks, setRevisionRemarks] = useState('');

  const inputStyles = "border border-gray-300 rounded-md px-3 py-2 focus:ring-2 focus:ring-primary outline-none w-full bg-white text-sm transition-all";
  const labelStyles = "block text-xs font-bold text-gray-700 mb-1";
  const lockedInputStyles = "border border-gray-200 rounded-md px-3 py-2 outline-none w-full bg-gray-100 text-gray-600 text-sm cursor-not-allowed select-text";
  const sectionHeader = "bg-primary-deep text-white px-4 py-2 rounded-t-lg flex items-center gap-2 font-bold uppercase tracking-wide";
  const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000';
  const PDF_PREVIEW_WINDOW_NAME = 'consolidated-loan-preview';

  // 1. STATE LOGIC: Form Data State
  const [loading, setLoading] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [showSummary, setShowSummary] = useState(false);
  const [mobileStep, setMobileStep] = useState(0);
  const formRef = useRef(null);
  const mobileSteps = [
    { id: 'borrower', label: "Borrower's Information" },
    { id: 'agreement', label: 'Loan Agreement' },
    { id: 'requirements', label: 'Requirements & Details' },
    { id: 'review', label: 'Review & Submit' },
  ];
  // Tracks fields populated from the system profile so they render read-only
  // and can't be edited, focused, or pasted into.
  const [lockedFields, setLockedFields] = useState(() => new Set());

  const isLockedField = (name) => lockedFields.has(name);

  const blockInteraction = (event) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const lockedInputProps = (name) => {
    if (!isLockedField(name)) return null;
    return {
      readOnly: true,
      'aria-readonly': true,
      tabIndex: -1,
      onKeyDown: blockInteraction,
      onPaste: blockInteraction,
      onDrop: blockInteraction,
      onMouseDown: blockInteraction,
      title: 'Auto-filled from your member profile and cannot be edited here.',
    };
  };

  const inputClassFor = (name) => (isLockedField(name) ? lockedInputStyles : inputStyles);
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
    user_email: '',
    borrower_id_type: '',
    borrower_id_number: '',
    member_class: '',  // Empty until live MIGS label loads — prevents wrong 3x default capping a MIGS member.
  });

  // Collateral rows the applicant declares against this loan. Persisted post-submit
  // into loan_collateral, one row per item, linked by loan control_number.
  const [collaterals, setCollaterals] = useState([]);
  const [collateralUploadingIndex, setCollateralUploadingIndex] = useState(null);
  const [collateralPreviews, setCollateralPreviews] = useState({});
  const collateralFileInputRefs = useRef({});
  const loanSubmitInFlight = useRef(false);
  const persistedCollateralPaths = useRef(new Set());
  const uploadedCollateralPaths = useRef(new Set());
  const [revisionCollateralLoaded, setRevisionCollateralLoaded] = useState(false);

  const COLLATERAL_TYPES = [
    { value: 'co_maker',    label: 'Co-Maker Guarantee' },
    { value: 'cbu_shares',  label: 'CBU / Share Capital' },
    { value: 'chattel',     label: 'Chattel (vehicle, equipment)' },
    { value: 'real_estate', label: 'Real Estate' },
    { value: 'atm_hold',    label: 'ATM Hold' },
    { value: 'other',       label: 'Other' },
  ];

  const addCollateral = () => {
    setCollaterals((rows) => [...rows, { type: '', description: '', document_url: '' }]);
  };

  const removeCollateral = (index) => {
    setCollaterals((rows) => {
      const removed = rows[index];
      const path = removed?.document_url;
      if (path && !persistedCollateralPaths.current.has(path)) {
        setCollateralPreviews((prev) => {
          if (!prev[path]) return prev;
          URL.revokeObjectURL(prev[path]);
          const { [path]: _drop, ...rest } = prev;
          return rest;
        });

        supabase.storage
          .from('Supporting_Documents')
          .remove([path])
          .then(({ error }) => {
            if (error) console.warn('Failed to remove collateral photo from storage:', error.message);
          });
        uploadedCollateralPaths.current.delete(path);
      }
      return rows.filter((_, i) => i !== index);
    });
  };

  useEffect(() => {
    return () => {
      setCollateralPreviews((prev) => {
        Object.values(prev).forEach((url) => URL.revokeObjectURL(url));
        return {};
      });
      const orphanedPaths = [...uploadedCollateralPaths.current];
      uploadedCollateralPaths.current.clear();
      if (orphanedPaths.length) {
        supabase.storage.from('Supporting_Documents').remove(orphanedPaths).then(({ error }) => {
          if (error) console.warn('Failed to clean up unused collateral photos:', error.message);
        });
      }
    };
  }, []);

  const updateCollateral = (index, field, value) => {
    setCollaterals((rows) => rows.map((row, i) => (i === index ? { ...row, [field]: value } : row)));
  };

  const handleCollateralImageUpload = async (event, index, row) => {
    const file = event.target.files?.[0];
    event.target.value = '';

    if (!file) return;
    if (!file.type || !file.type.startsWith('image/')) {
      addNotification('Please choose an image file for the collateral photo.', 'warning');
      return;
    }

    try {
      setCollateralUploadingIndex(index);
      const safeName = String(file.name || 'image').replace(/[^a-zA-Z0-9._-]+/g, '_');
      const storagePath = `loan_collateral/${formData.control_no}/${index}_${Date.now()}_${safeName}`;

      const { error } = await supabase.storage
        .from('Supporting_Documents')
        .upload(storagePath, file, { upsert: false, contentType: file.type || 'image/*' });

      if (error) {
        throw new Error(error.message || 'Failed to upload collateral image.');
      }

      const previousPath = row?.document_url;
      if (previousPath && !persistedCollateralPaths.current.has(previousPath)) {
        const { error: removeError } = await supabase.storage
          .from('Supporting_Documents')
          .remove([previousPath]);
        if (removeError) console.warn('Failed to remove replaced collateral photo:', removeError.message);
        uploadedCollateralPaths.current.delete(previousPath);
      }
      uploadedCollateralPaths.current.add(storagePath);
      updateCollateral(index, 'document_url', storagePath);

      const localPreview = URL.createObjectURL(file);
      setCollateralPreviews((prev) => {
        const next = { ...prev };
        if (next[storagePath]) URL.revokeObjectURL(next[storagePath]);
        next[storagePath] = localPreview;
        return next;
      });

      addNotification('Collateral image uploaded successfully.', 'success');
    } catch (err) {
      addNotification(err?.message || 'Unable to upload collateral image.', 'error');
    } finally {
      setCollateralUploadingIndex(null);
    }
  };

  /*
    ============================================================
    LOAN CALCULATOR — Constants & State
    ------------------------------------------------------------
    Policy values (debt ceiling multiplier, 6-month rule, term
    options, monthly interest factor) live here as named constants
    so the UI developer never needs to hunt through the JSX.
    Update them in one place if cooperative policy changes.
    ============================================================
  */
  // Loan Calculator state
  const NEW_LOAN_NET_PROCEEDS = 0; // HARD CODED per policy for NEW
  const RENEWAL_DEDUCTIONS = 0;    // placeholder until deduction sources are wired
  const MIN_PAID_MONTHS_FOR_RENEWAL = 6;
  const MONTHLY_INTEREST_FACTOR = 0.0083;
  const TERM_OPTIONS = [12, 24, 36, 48, 60];
  const [calcResult, setCalcResult] = useState(null);
  const [existingLoan, setExistingLoan] = useState(null);
  const [borrowerMemberId, setBorrowerMemberId] = useState(null);
  const { data: migsLabel, status: migsLabelStatus } = useMigsLabel(borrowerMemberId);
  // Loan eligibility (single source of truth). Server decides can_apply_new / can_renew;
  // this UI only greyscales accordingly. Simulation is gated via ?sim=<state> URL flag
  // and only honored outside production or for explicitly-flagged demo accounts.
  const { data: eligibility, status: eligibilityStatus } = useLoanEligibility(borrowerMemberId, {
    allowSimulation: false,
    loanType: 'consolidated',
  });
  const canApplyNew = eligibility ? Boolean(eligibility.can_apply_new) : true;
  const canRenew = eligibility ? Boolean(eligibility.can_renew) : true;
  const eligibilityReady = eligibilityStatus === 'ready';
  // The PDF's New/Renewal tick comes from the form, which starts on "New" and
  // only flips to Renewal once eligibility has loaded. Hold Print/Download until
  // then so the default can't be stamped by mistake. "error" also releases it so
  // a failed lookup never leaves the buttons stuck.
  const pdfNotReady = !(eligibilityStatus === 'ready' || eligibilityStatus === 'error');
  const [renewalError, setRenewalError] = useState('');
  const [sixMonthOverride, setSixMonthOverride] = useState(false);

  const isRenewal = String(formData.application_type || '').toLowerCase() === 'renewal';

  // Snap the selected application_type to whichever option is actually allowed
  // once eligibility lands. Prevents a user from staying on a disabled radio.
  useEffect(() => {
    if (isRevisionEdit || !eligibilityReady) return;
    if (formData.application_type === 'New' && !canApplyNew && canRenew) {
      setFormData((prev) => ({ ...prev, application_type: 'Renewal' }));
    } else if (formData.application_type === 'Renewal' && !canRenew && canApplyNew) {
      setFormData((prev) => ({ ...prev, application_type: 'New' }));
    }
  }, [isRevisionEdit, eligibilityReady, canApplyNew, canRenew, formData.application_type]);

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
        if (!user) { setRenewalError('Please sign in to apply for renewal.'); return; }

        const account = await resolveAccountFromSessionUser(user);
        const memberId = account?.user_id || account?.auth_user_id || user.id;

        const { data: loanRows, error } = await supabase
          .from('loans')
          .select('control_number, principal_amount, loan_amount, monthly_amortization, term, application_date, loan_status, member_id')
          .eq('member_id', memberId)
          .order('application_date', { ascending: false });

        if (!isMounted) return;
        if (error) { setRenewalError(error.message); return; }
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
          if (payErr) { setRenewalError(payErr.message); return; }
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
        const monthsPaidByPayments = monthly > 0 ? Math.floor(active.paid / monthly) : 0;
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

  // DEV/SIMULATION: forces the 6-month payment requirement to pass
  const overrideSixMonthsPaid = () => setSixMonthOverride(true);

  // Real override: the Bookkeeper approved an early renewal for this loan.
  // Unlike the simulation above it does NOT pretend any payments were made, so
  // the existing balance is still deducted in full (see simulatedRemainingBalance).
  const renewalOverrideApproved = Boolean(eligibility?.override_applied);
  const sixMonthsPaid = renewalOverrideApproved || sixMonthOverride || (existingLoan?.paidMonths ?? 0) >= MIN_PAID_MONTHS_FOR_RENEWAL;
  const simulatedRemainingBalance = (() => {
    const balance = Number(existingLoan?.remainingBalance || 0);
    const monthly = Number(existingLoan?.monthlyAmortization || 0);
    if (!sixMonthOverride || monthly <= 0) return balance;
    return Math.max(balance - (monthly * MIN_PAID_MONTHS_FOR_RENEWAL), 0);
  })();
  const [riskCategories, setRiskCategories] = useState({});

  useEffect(() => {
    let isMounted = true;
    (async () => {
      const { data, error } = await supabase
        .from('stress_index_category')
        .select('stress_index_category_id, code, label');
      if (!isMounted || error || !data) return;
      const map = {};
      data.forEach((row) => { map[row.code] = row; });
      setRiskCategories(map);
    })();
    return () => { isMounted = false; };
  }, []);

  const computeMonthlyAmortization = (principal, term) => {
    if (!principal || !term) return 0;
    return (principal / term) + (principal * MONTHLY_INTEREST_FACTOR);
  };

  const classifyRisk = (rawStressPct) => classifyStress(rawStressPct, riskCategories);

  const evaluateLoan = () => {
    const principal = Number(formData.loan_amount_numeric || 0);
    const netPay = Number(formData.latest_net_pay || 0);
    const shareCapital = Number(formData.share_capital || 0);
    const memberClass = String(formData.member_class || '').toUpperCase();

    if (!principal || !netPay || !shareCapital) {
      setCalcResult({ error: 'Please ensure Net Pay, Share Capital, and Loan Amount are filled.' });
      return;
    }

    // Block evaluation until the live MIGS label resolves — silent defaults
    // would cap a MIGS member at 3x and cause a wrong rejection.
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

    // Source of truth: official snapshot multiplier when present, otherwise
    // the conservative fallback derived from member_class.
    const multiplier = Number(migsLabel?.loan_multiplier) || (memberClass === 'MIGS' ? 5 : 3);
    const existingBalance = isRenewal ? Number(simulatedRemainingBalance || 0) : 0;
    // Net Proceeds: NEW = hardcoded 0 ; RENEWAL = New Loan Amount − Existing Active Balance − Deductions
    const netProceeds = isRenewal
      ? (principal - existingBalance - RENEWAL_DEDUCTIONS)
      : NEW_LOAN_NET_PROCEEDS;
    const maxAllowed = (shareCapital * multiplier) - netProceeds;
    const eligible = principal <= maxAllowed;

    // Loan Capacity (max new loan the member can avail)
    // NEW: principal ≤ SC × M  → capacity = SC × M
    // RENEWAL: principal ≤ SC × M − (principal − existingBalance − deductions)
    //          → 2·principal ≤ SC × M + existingBalance + deductions
    //          → capacity = (SC × M + existingBalance + deductions) / 2
    const loanCapacity = isRenewal
      ? Math.max(((shareCapital * multiplier) + existingBalance + RENEWAL_DEDUCTIONS) / 2, 0)
      : Math.max(shareCapital * multiplier, 0);

    // Affordability rule: monthly amortization must not exceed 40% of net pay.
    const AFFORDABILITY_CAP_PCT = 40;

    let suggestedTerm = null;
    let suggestedAmortization = 0;
    let suggestedStress = 0;
    for (const t of TERM_OPTIONS) {
      const ma = computeMonthlyAmortization(principal, t);
      const stress = (ma / netPay) * 100;
      if (stress <= AFFORDABILITY_CAP_PCT) {
        suggestedTerm = t;
        suggestedAmortization = ma;
        suggestedStress = stress;
        break;
      }
    }

    if (!suggestedTerm) {
      const t = TERM_OPTIONS[TERM_OPTIONS.length - 1];
      suggestedTerm = t;
      suggestedAmortization = computeMonthlyAmortization(principal, t);
      suggestedStress = (suggestedAmortization / netPay) * 100;
    }

    // Loan Eligibility Status: Monthly Amortization < Take Home Pay * 0.40
    const takeHomeThreshold = netPay * 0.40;
    const eligibilityPass = suggestedAmortization < takeHomeThreshold;

    setCalcResult({
      eligible,
      maxAllowed,
      multiplier,
      memberClass,
      monthlyPayment: suggestedAmortization,
      suggestedTerm,
      // Always show the actual computed stress percentage, even if it exceeds
      // the 40% ceiling. The classifier and blocker still treat anything > 40%
      // as High Risk — only the display number stays unclamped.
      stressIndex: suggestedStress,
      stressIndexOverCap: suggestedStress > STRESS_INDEX_CEILING,
      risk: classifyRisk(suggestedStress),
      netProceeds,
      existingBalance,
      isRenewal,
      loanCapacity,
      amountFitsSomeTerm: suggestedStress <= AFFORDABILITY_CAP_PCT,
      takeHomePay: netPay,
      takeHomeThreshold,
      eligibilityPass,
    });
  };

  const exceedsCeiling = calcResult && !calcResult.error && !calcResult.eligible;
  const renewalBlocked = isRenewal && (!existingLoan || !sixMonthsPaid);
  const eligibilityFailed = calcResult && !calcResult.error && calcResult.eligibilityPass === false;

  /*
    Eligibility preview values
    --------------------------
    The Loan Eligibility Status card needs to show as soon as
    Share Capital + Latest Net Pay are present (before a loan amount
    is even picked). When calcResult exists we trust its numbers;
    otherwise we render the 40% threshold using the form fields and
    treat Monthly Amortization as 0 → PASS (no obligation yet).
  */
  const previewNetPay = Number(formData.latest_net_pay || 0);
  const previewShareCapital = Number(formData.share_capital || 0);
  const showEligibilityCard = !!calcResult && !calcResult.error
    ? true
    : (previewNetPay > 0 && previewShareCapital > 0);
  const eligibilityCardData = calcResult && !calcResult.error
    ? {
        monthlyPayment: calcResult.monthlyPayment,
        takeHomeThreshold: calcResult.takeHomeThreshold,
        takeHomePay: calcResult.takeHomePay,
        eligibilityPass: calcResult.eligibilityPass,
      }
    : {
        monthlyPayment: 0,
        takeHomeThreshold: previewNetPay * 0.40,
        takeHomePay: previewNetPay,
        eligibilityPass: true,
      };

  const loanAmountCapacity = (() => {
    const shareCapital = Number(formData.share_capital || 0);
    if (!shareCapital || !migsLabel || (isRenewal && !existingLoan)) return 0;
    const multiplier = Number(migsLabel.loan_multiplier) || 3;
    if (isRenewal) {
      const balance = Number(simulatedRemainingBalance || 0);
      return Math.floor(((shareCapital * multiplier) + balance + RENEWAL_DEDUCTIONS) / 2);
    }
    return Math.floor(shareCapital * multiplier);
  })();
  const loanAmountCapacityReady = Number(formData.share_capital) > 0
    && Boolean(migsLabel)
    && (!isRenewal || Boolean(existingLoan));

  useEffect(() => {
    const principal = Number(formData.loan_amount_numeric || 0);
    if (loanAmountCapacityReady && principal > loanAmountCapacity) {
      setFormData((prev) => ({ ...prev, loan_amount_numeric: '' }));
    }
  }, [formData.loan_amount_numeric, loanAmountCapacity, loanAmountCapacityReady]);

  // For a renewal, recommendLoan()'s amount is only net-pay/capacity aware --
  // it doesn't know the member has an existing balance to pay off. Without a
  // floor here, the "Recommended for you" amount can come back below that
  // balance (e.g. recommends P60,000 while P66,667 is still owed), which
  // would leave the member short and confused by a negative net proceeds
  // figure if they click "Use this". Raise minAmount to the renewal payoff
  // (snapped to the form's P5,000 step) so the recommendation always at
  // least covers paying off the old loan.
  const renewalPayoffFloor = isRenewal
    ? Math.ceil((Number(simulatedRemainingBalance || 0) + RENEWAL_DEDUCTIONS) / 5000) * 5000
    : 0;

  const loanRecommendation = recommendLoan({
    netPay: Number(formData.latest_net_pay || 0),
    capacity: loanAmountCapacity,
    minAmount: Math.max(Number(CONSOLIDATED_LOAN_AMOUNT_OPTIONS[0]), renewalPayoffFloor),
    maxAmount: Number(CONSOLIDATED_LOAN_AMOUNT_OPTIONS[CONSOLIDATED_LOAN_AMOUNT_OPTIONS.length - 1]),
    step: 5000,
    terms: TERM_OPTIONS,
    interestFactor: MONTHLY_INTEREST_FACTOR,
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

  useEffect(() => {
    const principal = Number(formData.loan_amount_numeric || 0);
    const netPay = Number(formData.latest_net_pay || 0);
    const shareCapital = Number(formData.share_capital || 0);
    if (!principal || !netPay || !shareCapital) {
      setCalcResult(null);
      return;
    }
    if (isRenewal && !existingLoan) {
      setCalcResult(null);
      return;
    }
    evaluateLoan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData.loan_amount_numeric, formData.latest_net_pay, formData.share_capital, formData.member_class, isRenewal, existingLoan]);

  // 2. HANDLER: Update State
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

  // Whitelist of fields the backend's LoanPdfRequest accepts. Anything outside
  // this list is dropped before sending so unrelated UI state (member_class,
  // computed previews, etc.) can't break server-side validation.
  const PDF_PAYLOAD_FIELDS = [
    'application_type', 'control_no', 'date_applied',
    'surname', 'first_name', 'middle_name',
    'contact_no', 'latest_net_pay', 'share_capital', 'residence_address',
    'date_of_birth', 'age', 'civil_status', 'gender',
    'tin_no', 'gsis_sss_no', 'employer_name', 'office_address',
    'spouse_name', 'spouse_occupation',
    'loan_amount_words', 'loan_amount_numeric',
    'loan_purpose', 'loan_purpose_other',
    'loan_term_months', 'monthly_amortization',
    'source_of_income', 'user_email',
    'borrower_id_type', 'borrower_id_number',
    'bonus_amount_words', 'bonus_amount_numeric',
  ];

  const buildPdfPayload = () => {
    const payload = {};
    PDF_PAYLOAD_FIELDS.forEach((key) => {
      const raw = formData[key];
      payload[key] = raw === null || raw === undefined ? '' : String(raw);
    });
    return payload;
  };

  const handlePrintPdf = async ({ download = false } = {}) => {
    setPrinting(true);

    try {
      const response = await fetch(`${API_BASE_URL}/api/loans/consolidated/print-pdf`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/pdf',
        },
        body: JSON.stringify(buildPdfPayload()),
      });

      if (!response.ok) {
        // Try JSON first (FastAPI HTTPException), then fall back to plain text
        // so the user sees the real reason instead of a generic message.
        const contentType = response.headers.get('content-type') || '';
        let detail = '';
        if (contentType.includes('application/json')) {
          const body = await response.json().catch(() => ({}));
          if (Array.isArray(body?.detail)) {
            // Pydantic validation errors come back as a list of {loc, msg, type}
            detail = body.detail
              .map((e) => `${(e.loc || []).join('.')}: ${e.msg || e.type}`)
              .join(' • ');
          } else {
            detail = body?.detail || body?.message || '';
          }
        } else {
          detail = await response.text().catch(() => '');
        }
        throw new Error(detail || `HTTP ${response.status} ${response.statusText}` || 'Unable to generate the consolidated loan PDF.');
      }

      const blob = await response.blob();
      if (!blob || blob.size === 0) {
        throw new Error('Server returned an empty PDF.');
      }

      const objectUrl = URL.createObjectURL(blob);
      // On mobile "Download PDF" skips the preview tab and saves the file; the
      // popup-blocked fallback below does the actual download.
      const previewWindow = download ? null : window.open(objectUrl, PDF_PREVIEW_WINDOW_NAME);

      if (!previewWindow) {
        // Popup was blocked — fall back to direct download so the action isn't lost.
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = 'CONSOLIDATED_LOAN_FILLED.pdf';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } else {
        previewWindow.focus();
      }

      setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
    } catch (error) {
      console.error('Consolidated loan PDF error:', error);
      addNotification(`Print error: ${error.message}`, 'error');
    } finally {
      setPrinting(false);
    }
  };

  const isMarriedCivilStatus = String(formData.civil_status || '').trim().toLowerCase() === 'married';
  const hasComputedAmortization = Number(formData.monthly_amortization || 0) > 0;
  const actualPrincipal = Number(formData.loan_amount_numeric || 0);
  const actualTerm = Number(formData.loan_term_months || 0);
  const actualNetPay = Number(formData.latest_net_pay || 0);
  const actualMonthlyAmortization = hasComputedAmortization
    ? Number(formData.monthly_amortization || 0)
    : (actualPrincipal && actualTerm ? computeMonthlyAmortization(actualPrincipal, actualTerm) : 0);
  // Exact stress percentage — shown to the cashier as-is (no display cap).
  // Anything above STRESS_INDEX_CEILING (40%) still blocks submission and
  // gets the High Risk classification; only the rendered number stays raw.
  const actualStressIndex = actualNetPay > 0
    ? (actualMonthlyAmortization / actualNetPay) * 100
    : 0;
  const stressIndexExceeded =
    actualNetPay > 0 && actualMonthlyAmortization > 0 && actualStressIndex > STRESS_INDEX_CEILING;
  const submissionBlockMessage =
    stressIndexExceeded ? 'Monthly amortization exceeds latest net pay.' :
    exceedsCeiling ? 'Loan amount exceeds the allowed debt ceiling.' :
    renewalBlocked ? 'Renewal requires an existing active loan with at least 6 paid months.' :
    eligibilityFailed ? 'Monthly amortization must be below 40% of take-home pay.' : '';

  const formatCurrency = (value) => {
    const numeric = Number(value || 0);
    if (!Number.isFinite(numeric) || numeric <= 0) return '—';
    return numeric.toLocaleString('en-PH', {
      style: 'currency',
      currency: 'PHP',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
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

        const newlyLocked = new Set();
        const recordLocked = (name, sourceValue) => {
          const stringified = sourceValue === null || sourceValue === undefined
            ? ''
            : String(sourceValue).trim();
          if (stringified !== '') newlyLocked.add(name);
        };

        recordLocked('surname', profile.surname ?? profile.last_name);
        recordLocked('first_name', profile.first_name);
        recordLocked('middle_name', profile.middle_name ?? profile.middle_initial);
        recordLocked('contact_no', profile.contact_number ?? profile.contact_no);
        recordLocked('residence_address', profile.permanent_address ?? profile.residence_address);
        recordLocked('date_of_birth', profile.date_of_birth);
        recordLocked('age', profile.age);
        recordLocked('civil_status', profile.civil_status);
        recordLocked('gender', profile.gender);
        recordLocked('tin_no', profile.tin_number ?? profile.tin_no);
        recordLocked('borrower_id_type', profile.tin_number ?? profile.tin_no);
        recordLocked('borrower_id_number', profile.tin_number ?? profile.tin_no);
        recordLocked('gsis_sss_no', profile.gsis_sss_no);
        recordLocked('employer_name', profile.employer_name ?? profile.occupation);
        recordLocked('office_address', profile.office_address);
        recordLocked('spouse_name', profile.spouse_name);
        recordLocked('spouse_occupation', profile.spouse_occupation);
        recordLocked('latest_net_pay', profile.latest_net_pay);
        recordLocked('share_capital', profile.share_capital);
        recordLocked('member_class', profile.member_class ?? profile.class);

        setLockedFields(newlyLocked);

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

    // Resolve the current member's id so the MIGS label hook can fetch the
    // official classification. The /api/migs/label endpoint accepts either a
    // UUID or a membership_id, so any of these works.
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user || !isMounted) return;
        const account = await resolveAccountFromSessionUser(user);
        const id = account?.user_id || account?.auth_user_id || user.id;
        if (isMounted && id) setBorrowerMemberId(id);
      } catch {
        // Not signed in or lookup failed — capacity calc will block until label loads.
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
        }));
        setRevisionRemarks(
          loanRow.raw_payload?.optionalFields?.loan_revision_details?.remarks
            || loanRow.raw_payload?.optionalFields?.manager_review_details?.remarks
            || ''
        );

        const { data: collateralRows, error: collateralError } = await supabase
          .from('loan_collateral')
          .select('collateral_id, collateral_type, description, document_url')
          .eq('loan_control_number', editControlNumber);
        if (collateralError) throw collateralError;
        const normalizedCollaterals = (collateralRows || []).map((row) => ({
          collateral_id: row.collateral_id,
          type: row.collateral_type,
          description: row.description,
          document_url: row.document_url || '',
        }));
        persistedCollateralPaths.current = new Set(
          normalizedCollaterals.map((row) => row.document_url).filter(Boolean)
        );
        setCollaterals(normalizedCollaterals);
        setRevisionCollateralLoaded(true);
      } catch (err) {
        addNotification(err.message || 'Unable to load your loan application for editing.', 'error');
      }
    })();
    return () => {
      isMounted = false;
    };
  }, [isRevisionEdit, editControlNumber]);

  // When the live MIGS label resolves, override the locally-cached member_class
  // so capacity math (5x vs 3x) reflects the official cooperative snapshot.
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

  const [feeBreakdown, setFeeBreakdown] = useState(null);
  const [interestRatePercent, setInterestRatePercent] = useState(null);
  const [interestRateStatus, setInterestRateStatus] = useState('idle');

  useEffect(() => {
    let cancelled = false;
    const principal = Number(formData.loan_amount_numeric || 0);
    const term = Number(formData.loan_term_months || 0);

    if (!principal || !term) {
      setFormData((prev) => ({ ...prev, monthly_amortization: '' }));
      setFeeBreakdown(null);
      setInterestRatePercent(null);
      setInterestRateStatus('idle');
      return () => {
        cancelled = true;
      };
    }

    setInterestRatePercent(null);
    setInterestRateStatus('loading');
    const timer = setTimeout(async () => {
      try {
        const data = await computeLoan(buildConsolidatedPayload(formData));
        if (cancelled) return;
        const rate = Number(data?.interest_rate_percent);
        if (Number.isFinite(rate) && rate > 0) {
          setInterestRatePercent(rate);
          setInterestRateStatus('ready');
        } else {
          setInterestRateStatus('error');
        }
        setFeeBreakdown(data?.deductions ? { ...data.deductions, net_proceeds: data.net_proceeds } : null);
        setFormData((prev) => ({
          ...prev,
          monthly_amortization: data?.monthly_amortization ? String(data.monthly_amortization) : prev.monthly_amortization,
          total_interest: data?.total_interest ? String(data.total_interest) : prev.total_interest,
        }));
      } catch {
        if (cancelled) return;
        setInterestRateStatus('error');
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [formData.loan_amount_numeric, formData.loan_term_months]);

  // 3. LOGIC: Database Insertion
  const submitApplication = async () => {
    if (loanSubmitInFlight.current) return;
    loanSubmitInFlight.current = true;
    setLoading(true);

    try {
      if (isRevisionEdit) {
        if (!revisionCollateralLoaded) {
          throw new Error('Collateral details are still loading. Please wait and try again.');
        }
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
        }, collaterals.map((collateral) => ({
          collateral_id: collateral.collateral_id || null,
          collateral_type: collateral.type,
          description: collateral.description,
          document_url: collateral.document_url || null,
        })));
        uploadedCollateralPaths.current.clear();
        setSubmittedOpen(true);
        return;
      }

      const submitResult = await submitUnifiedLoan({
        loanTypeCode: 'CONSOLIDATED',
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
          // Persist form-time values used by the Repayment Stress Index so the
          // risk model has authoritative inputs even if the PDS is updated
          // later or doesn't have the relevant columns.
          // loans.latest_net_pay / share_capital are bigint -- a decimal
          // string like "27800.00" fails to cast ("invalid input syntax for
          // type bigint"), so round to a whole number before sending.
          latest_net_pay: formData.latest_net_pay ? Math.round(Number(formData.latest_net_pay)) : null,
          share_capital: formData.share_capital ? Math.round(Number(formData.share_capital)) : null,
          consolidated_notes: null,
        },
      });

      // Insert declared collateral rows against the freshly created loan.
      // Non-blocking for the applicant: a collateral write failure logs a warning
      // but does not roll back the loan (Bookkeeper can add collateral during review).
      const controlNumber = submitResult?.controlNumber || formData.control_no;
      if (collaterals.length > 0 && controlNumber) {
        try {
          await insertLoanCollateralRows(controlNumber, collaterals);
          uploadedCollateralPaths.current.clear();
        } catch (collateralError) {
          console.error('Loan created, but collateral insert failed:', collateralError);
          addNotification(
            `Loan submitted, but collateral could not be saved: ${collateralError?.message || 'unknown database error'}. Contact the Bookkeeper before review.`,
            'error'
          );
        }
      } else {
        uploadedCollateralPaths.current.clear();
      }

      setSubmittedOpen(true);
    } catch (err) {
      // Supabase errors put the real cause on .details / .hint / .message.
      const reason = err?.details || err?.hint || err?.message || String(err);
      console.error('Consolidated loan submission failed:', err);
      addNotification("Submission error: " + reason, "error");
    } finally {
      loanSubmitInFlight.current = false;
      setLoading(false);
    }
  };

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
    if (validateMobileStep(mobileStep)) {
      setMobileStep((step) => Math.min(step + 1, mobileSteps.length - 1));
    }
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

  const handleFormSubmit = (e) => {
    e.preventDefault();

    if (mobileStep < mobileSteps.length - 1 && window.matchMedia('(max-width: 767px)').matches) {
      goToNextMobileStep();
      return;
    }
    if (window.matchMedia('(max-width: 767px)').matches && !validateAllMobileSteps()) return;

    // Explicit reasons — silent returns make submission look "broken" when it
    // is really blocked by a guard.
    if (loading) return;
    if (printing) {
      addNotification('Please wait — the form is still generating a PDF.', 'warning');
      return;
    }
    if (!loanAmountCapacityReady) {
      addNotification('Unable to verify your share-capital loan limit. Please wait for your loan details to load and try again.', 'error');
      return;
    }
    if (actualPrincipal > loanAmountCapacity) {
      addNotification('Loan amount exceeds your share-capital limit. Please lower the amount.', 'error');
      return;
    }
    if (exceedsCeiling) {
      addNotification('Loan amount exceeds your ceiling. Please lower the amount.', 'error');
      return;
    }
    if (!isRevisionEdit && renewalBlocked) {
      addNotification('Renewal is not available for this account yet.', 'error');
      return;
    }
    if (eligibilityFailed) {
      addNotification(eligibility?.reason || 'You are not currently eligible to apply for a loan.', 'error');
      return;
    }
    if (stressIndexExceeded) {
      addNotification('Your Repayment Stress Index exceeds the allowed threshold. Reduce the amount or extend the term.', 'error');
      return;
    }
    if (!isRevisionEdit) {
      if (eligibilityReady && !canApplyNew && !canRenew) {
        addNotification(eligibility?.reason || 'You are not currently eligible to apply for a loan.', 'error');
        return;
      }
      if (eligibilityReady && formData.application_type === 'New' && !canApplyNew) {
        addNotification('New applications are not permitted for your account at this time.', 'error');
        return;
      }
      if (eligibilityReady && formData.application_type === 'Renewal' && !canRenew) {
        addNotification('Renewals are not permitted for your account at this time.', 'error');
        return;
      }
    }
    setShowSummary(true);
  };

  const handleConfirmSubmit = async () => {
    await submitApplication();
    setShowSummary(false);
  };

  return (
    <div className="flex flex-col min-h-screen bg-gray-100 pb-44">
      {/* Header (Unchanged) */}
      <header className="w-full bg-[#E9F7DE] min-h-20 shadow-lg flex px-4 py-3 sm:px-6">
        <div className="flex w-full flex-col items-start justify-between gap-3 sm:flex-row sm:items-center sm:gap-4">
          <div className="flex min-w-0 flex-row items-center gap-3 sm:gap-4">
          <img src="/img/ttmpc logo.png" alt="Logo" className="h-12 w-auto" />
          <div className="min-w-0 flex flex-col">
            <h1 className="break-words text-xs font-bold text-primary-deep sm:text-sm">Tubungan Teacher's Multi‑Purpose Cooperative</h1>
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

      {/* Main Form Wrapping everything */}
      <LoanSubmittedDialog
        open={submittedOpen}
        message={isRevisionEdit
          ? 'Your revised Consolidated loan application was resubmitted. The Bookkeeper will review it again.'
          : 'Your Consolidated loan application was submitted. You can follow its progress under My Loans.'}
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

      <form ref={formRef} noValidate={window.matchMedia('(max-width: 767px)').matches} onSubmit={handleFormSubmit} className="px-3 sm:px-4">
        <section className="grid gap-6 px-3 sm:gap-8 sm:px-4">
          <h1 className="mt-8 text-center text-xl font-bold text-primary sm:mt-12 sm:text-2xl">CONSOLIDATED LOAN APPLICATION</h1>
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
                  <input
                    type="radio"
                    name="application_type"
                    value="New"
                    checked={formData.application_type === 'New'}
                    onChange={handleChange}
                    disabled={!canApplyNew}
                    className="h-4 w-4 accent-primary disabled:cursor-not-allowed"
                  />
                  <span className="text-sm font-semibold text-gray-700">New</span>
                </label>
                <label
                  className={`flex items-center space-x-2 ${canRenew ? 'cursor-pointer' : 'cursor-not-allowed opacity-50 grayscale'}`}
                  title={canRenew ? '' : (eligibility?.reason || 'Renewal requires 6 recorded monthly payments on the active loan.')}
                >
                  <input
                    type="radio"
                    name="application_type"
                    value="Renewal"
                    checked={formData.application_type === 'Renewal'}
                    onChange={handleChange}
                    disabled={!canRenew}
                    className="h-4 w-4 accent-primary disabled:cursor-not-allowed"
                  />
                  <span className="text-sm font-semibold text-gray-700">Renewal</span>
                  {isRenewal && existingLoan && (
                    <span className={`ml-1 inline-flex items-center text-[10px] font-semibold px-1.5 py-0.5 rounded ${sixMonthsPaid ? 'bg-[#E9F7DE] text-[#2E7D32]' : 'bg-red-50 text-red-600'}`}>
                      {renewalOverrideApproved ? '✓ Override approved' : sixMonthsPaid ? '✓ 6-month rule' : '✕ 6-month rule'}
                    </span>
                  )}
                </label>
                {eligibility?.simulation_active && (
                  <span className="inline-flex items-center px-2 py-0.5 text-[10px] font-bold rounded bg-amber-100 text-amber-800 border border-amber-300">
                    SIMULATION MODE
                  </span>
                )}
              </div>
              <div className="grid w-full grid-cols-1 gap-3 sm:flex sm:flex-wrap sm:gap-4 md:w-auto">
                <div>
                  <label className="block text-[10px] uppercase font-bold text-gray-500">Control No.</label>
                  <input type="text" name="control_no" value={formData.control_no} readOnly tabIndex={-1} aria-readonly title="System-generated control number." className="border border-gray-200 rounded px-2.5 py-1 text-xs w-full sm:w-40 bg-gray-100 text-gray-600 cursor-not-allowed select-text" />
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-bold text-gray-500">Date Applied</label>
                  <input type="date" name="date_applied" value={formData.date_applied} onChange={handleChange} className="border border-gray-300 rounded px-2.5 py-1 text-xs w-full sm:w-40" />
                </div>
              </div>
            </div>
          </div>
        </section>

        {isRenewal && (renewalError || (existingLoan && !sixMonthsPaid)) && (
          <div className="mt-4 max-w-6xl mx-auto w-full px-4 flex flex-wrap items-center gap-3">
            {renewalError && (
              <span className="text-xs text-red-600 font-semibold">{renewalError}</span>
            )}
            {existingLoan && !sixMonthsPaid && (
              <button
                type="button"
                onClick={overrideSixMonthsPaid}
                className="text-xs border border-primary text-primary-deep hover:bg-[#E9F7DE] font-bold px-3 py-1 rounded-md"
              >
                Simulate: Mark 6 months as paid
              </button>
            )}
          </div>
        )}

        {/* Section 1: BORROWER'S INFORMATION */}
        <div data-mobile-step="0" className={`${mobileStep === 0 ? 'block' : 'hidden'} mobile-step-transition md:block mt-10 bg-white rounded-lg shadow-md overflow-hidden max-w-6xl mx-auto w-full`}>
          <div className={sectionHeader}>
            <span className="bg-white text-primary-deep rounded-full w-6 h-6 flex items-center justify-center text-sm">1</span>
            BORROWER'S INFORMATION
          </div>


          <div className="p-4 sm:p-6 lg:p-8 grid grid-cols-1 md:grid-cols-3 gap-y-8 gap-x-6 md:gap-6">
            <div><label className={labelStyles}>Surname <span className="text-red-500">*</span></label><input type="text" name="surname" value={formData.surname} onChange={handleChange} className={inputClassFor('surname')} required {...lockedInputProps('surname')} /></div>
            <div><label className={labelStyles}>First Name <span className="text-red-500">*</span></label><input type="text" name="first_name" value={formData.first_name} onChange={handleChange} className={inputClassFor('first_name')} required {...lockedInputProps('first_name')} /></div>
            <div><label className={labelStyles}>Middle Name</label><input type="text" name="middle_name" value={formData.middle_name} onChange={handleChange} className={inputClassFor('middle_name')} {...lockedInputProps('middle_name')} /></div>
            <div><label className={labelStyles}>Contact No. <span className="text-red-500">*</span></label><input type="text" name="contact_no" value={formData.contact_no} onChange={handleChange} className={inputClassFor('contact_no')} required {...lockedInputProps('contact_no')} /></div>
            <div>
              <label className={labelStyles}>Latest Net Pay <span className="text-red-500">*</span></label>
              <div className="relative"><span className="absolute left-3 top-2 text-gray-400 text-xs">₱</span><input type="text" inputMode="decimal" name="latest_net_pay" value={formatWithCommas(formData.latest_net_pay)} onChange={(e) => handleChange({ target: { name: e.target.name, value: stripCommas(e.target.value) } })} className={`${inputClassFor('latest_net_pay')} pl-7 ${!isLockedField('latest_net_pay') && previewNetPay > 0 && eligibilityCardData.eligibilityPass ? 'bg-[#E9F7DE] border-primary' : ''}`} required {...lockedInputProps('latest_net_pay')} /></div>
            </div>
            <div>
              <label className={labelStyles}>Share Capital <span className="text-red-500">*</span></label>
              <div className="relative"><span className="absolute left-3 top-2 text-gray-400 text-xs">₱</span><input type="text" inputMode="decimal" name="share_capital" value={formatWithCommas(formData.share_capital)} onChange={(e) => handleChange({ target: { name: e.target.name, value: stripCommas(e.target.value) } })} className={`${inputClassFor('share_capital')} pl-7 ${!isLockedField('share_capital') && previewShareCapital > 0 && Number.isFinite(loanAmountCapacity) ? 'bg-[#E9F7DE] border-primary' : ''}`} required {...lockedInputProps('share_capital')} /></div>
            </div>
            <div className="md:col-span-3"><label className={labelStyles}>Residence Address <span className="text-red-500">*</span></label><input type="text" name="residence_address" value={formData.residence_address} onChange={handleChange} className={inputClassFor('residence_address')} required {...lockedInputProps('residence_address')} /></div>
            <div><label className={labelStyles}>Date of Birth <span className="text-red-500">*</span></label><input type="date" name="date_of_birth" value={formData.date_of_birth} onChange={handleChange} className={inputClassFor('date_of_birth')} required {...lockedInputProps('date_of_birth')} /></div>
            <div><label className={labelStyles}>Age <span className="text-red-500">*</span></label><input type="number" name="age" value={formData.age} onChange={handleChange} className={inputClassFor('age')} required {...lockedInputProps('age')} /></div>
            <div>
              <label className={labelStyles}>Civil Status <span className="text-red-500">*</span></label>
              <select name="civil_status" value={formData.civil_status} onChange={handleChange} className={inputClassFor('civil_status')} required disabled={isLockedField('civil_status')} aria-disabled={isLockedField('civil_status')} title={isLockedField('civil_status') ? 'Auto-filled from your member profile and cannot be edited here.' : undefined}><option value="">Select Status</option><option>Single</option><option>Married</option><option>Widowed</option></select>
            </div>
            <div>
              <label className={labelStyles}>Gender <span className="text-red-500">*</span></label>
              <select name="gender" value={formData.gender} onChange={handleChange} className={inputClassFor('gender')} required disabled={isLockedField('gender')} aria-disabled={isLockedField('gender')} title={isLockedField('gender') ? 'Auto-filled from your member profile and cannot be edited here.' : undefined}><option value="">Select Gender</option><option>Male</option><option>Female</option></select>
            </div>
            <div><label className={labelStyles}>TIN No. <span className="text-red-500">*</span></label><input type="text" name="tin_no" value={formData.tin_no} onChange={handleChange} inputMode="numeric" maxLength={TIN_FORMATTED_MAX_LENGTH} placeholder="123-456-789-000" className={inputClassFor('tin_no')} required {...lockedInputProps('tin_no')} /></div>
            <div><label className={labelStyles}>GSIS/SSS No. <span className="text-red-500">*</span></label><input type="text" name="gsis_sss_no" value={formData.gsis_sss_no} onChange={handleChange} className={inputClassFor('gsis_sss_no')} required {...lockedInputProps('gsis_sss_no')} /></div>
            <div className="md:col-span-2"><label className={labelStyles}>Employer's Name <span className="text-red-500">*</span></label><input type="text" name="employer_name" value={formData.employer_name} onChange={handleChange} className={inputClassFor('employer_name')} required {...lockedInputProps('employer_name')} /></div>
            <div className="md:col-span-1"><label className={labelStyles}>Office Address <span className="text-red-500">*</span></label><input type="text" name="office_address" value={formData.office_address} onChange={handleChange} className={inputClassFor('office_address')} required {...lockedInputProps('office_address')} /></div>
            {isMarriedCivilStatus ? (
              <>
                <div className="md:col-span-2"><label className={labelStyles}>Name of Spouse <span className="text-red-500">*</span></label><input type="text" name="spouse_name" value={formData.spouse_name} onChange={handleChange} className={inputClassFor('spouse_name')} required {...lockedInputProps('spouse_name')} /></div>
                <div className="md:col-span-1"><label className={labelStyles}>Spouse's Occupation <span className="text-red-500">*</span></label><input type="text" name="spouse_occupation" value={formData.spouse_occupation} onChange={handleChange} className={inputClassFor('spouse_occupation')} required {...lockedInputProps('spouse_occupation')} /></div>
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
                      <p className="text-xs text-gray-700">No amount in this form keeps your payment within {RECOMMENDED_STRESS_PCT}% of your net pay.</p>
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
                      <p className="text-xs text-gray-700">No amount in this form fits within {STRESS_INDEX_CEILING}% of your net pay.</p>
                    )}
                  </div>
                </div>
                <p className="mt-2 text-[11px] text-gray-700">
                  The recommendation keeps your payment at or below {RECOMMENDED_STRESS_PCT}% of your net pay. You may still choose any amount up to the maximum.
                </p>
              </div>
            )}
            {stressIndexExceeded && calcResult && !calcResult.error && (
              <div className="mb-5 rounded-md border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700 font-semibold">
                {calcResult.amountFitsSomeTerm
                  ? `Monthly amortization exceeds 40% of your net pay. Choose a term of ${calcResult.suggestedTerm} months or longer.`
                  : `Monthly amortization exceeds 40% of your net pay at every term. Lower the amount to ${formatCurrency(loanRecommendation?.maximum?.amount)} or less.`}
              </div>
            )}
            
            <div className="leading-relaxed sm:leading-[3.5rem]">
              I hereby apply for a loan in the amount of
              <input
                type="text"
                name="loan_amount_words"
                value={formData.loan_amount_words}
                readOnly
                tabIndex={-1}
                aria-readonly
                title="Auto-generated from the entered loan amount."
                className="border border-gray-200 rounded-md px-3 py-1.5 outline-none bg-gray-100 text-gray-600 text-sm mx-0 my-2 w-full sm:mx-2 sm:my-0 sm:w-[22rem] inline-block align-middle cursor-not-allowed select-text"
              />
              <div className="inline-flex items-center relative mr-2 align-middle leading-none">
                <span className="absolute left-3 text-gray-400 text-xs font-medium">Php</span>
                <input
                  type="number"
                  name="loan_amount_numeric"
                  value={formData.loan_amount_numeric}
                  onChange={handleChange}
                  min="10000"
                  max={Math.min(loanAmountCapacity, Number(CONSOLIDATED_LOAN_AMOUNT_OPTIONS[CONSOLIDATED_LOAN_AMOUNT_OPTIONS.length - 1]))}
                  disabled={!loanAmountCapacityReady}
                  step="1"
                  inputMode="numeric"
                  placeholder="Enter amount"
                  aria-label="Loan amount in pesos"
                  title={loanAmountCapacityReady ? `Maximum amount: ${formatCurrency(loanAmountCapacity)}.` : 'Waiting for your share-capital loan limit to load.'}
                  className="border border-gray-300 rounded-md pl-10 pr-3 py-1.5 focus:ring-2 focus:ring-primary outline-none bg-white text-sm transition-all w-full sm:w-48"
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
              <span className="relative inline-block mx-2 align-middle leading-none">
                <input
                  type="number"
                  name="loan_term_months"
                  value={formData.loan_term_months}
                  onChange={(e) => handleChange({ target: { name: e.target.name, value: clampTermMonths(e.target.value, 60) } })}
                  min={1}
                  max={60}
                  step={1}
                  placeholder="e.g. 15"
                  className="border border-gray-300 rounded-md px-3 py-1.5 focus:ring-2 focus:ring-primary outline-none bg-white text-sm transition-all w-full sm:w-32 text-gray-600"
                />
              </span>
              months with a monthly amortization of
              <input
                type="text"
                name="monthly_amortization"
                value={
                  hasComputedAmortization
                    ? Number(formData.monthly_amortization).toLocaleString('en-PH', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })
                    : ''
                }
                readOnly
                tabIndex={-1}
                aria-readonly
                title="System-computed from principal, term and interest rate."
                className={`border rounded-md px-3 py-1.5 outline-none text-sm transition-all mx-0 my-2 w-full sm:mx-2 sm:my-0 sm:w-48 inline-block align-middle cursor-not-allowed select-text ${
                  hasComputedAmortization
                    ? 'border-primary bg-[#E9F7DE] text-[#2E7D32] font-semibold'
                    : 'border-gray-200 bg-gray-100 text-gray-600'
                }`}
              />
              , which I promise to pay the amount to <strong>Tubungan Teachers' Multi Purpose Cooperative</strong>
              
              <br />
              
              <span className="block mt-2 leading-normal">
                <strong>(TTMPC)</strong> in accordance with the terms and conditions as stipulated in the Promissory Note of which I certify to have read and understood clearly. I bind myself to pay out my monthly salary and/or other benefits the required monthly amortization here on or surrender my ATM to TTMPC.
              </span>
            </div>

          </div>
        </div>
        {/* Section 2.5: COLLATERAL */}
        <div data-mobile-step="2" className={`${mobileStep === 2 ? 'block' : 'hidden'} mobile-step-transition md:block mt-8 bg-white rounded-xl shadow-sm ring-1 ring-gray-200 overflow-hidden max-w-6xl mx-auto w-full`}>
          <div className="bg-primary-deep text-white px-5 py-4 flex items-center gap-3">
            <span className="bg-white/15 ring-1 ring-white/25 rounded-lg w-9 h-9 flex items-center justify-center">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="flex flex-col leading-tight">
              <span className="text-sm font-bold uppercase tracking-wide">Loan Collateral</span>
              <span className="text-xs font-medium text-white/90">Secure your loan with eligible assets</span>
            </div>
          </div>

          <div className="p-5 sm:p-6 text-sm text-gray-800">
            <div className="mb-5">
              <p className="text-sm text-gray-700">
                Declare the assets, guarantees, or holdings securing this loan.
              </p>
              <p className="text-xs text-gray-500 mt-1">
                The Bookkeeper will review each item during evaluation.
              </p>
            </div>

            {collaterals.length === 0 ? (
              <div className="border-2 border-dashed border-gray-200 rounded-xl px-6 py-10 flex flex-col items-center text-center bg-gray-50/60">
                <span className="w-12 h-12 rounded-full bg-white ring-1 ring-gray-200 flex items-center justify-center mb-3">
                  <ShieldCheck className="h-6 w-6 text-gray-400" aria-hidden="true" />
                </span>
                <p className="text-sm font-semibold text-gray-800">No collateral added yet</p>
                <p className="text-xs text-gray-500 mt-1 max-w-sm">
                  Add at least one asset such as a vehicle, appliance, or savings deposit to back this loan.
                </p>
                <button
                  type="button"
                  onClick={addCollateral}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-member-green px-4 py-2 text-xs font-bold text-white hover:bg-[#154a19] focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-member-green transition-colors"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" /> Add collateral
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {collaterals.map((row, index) => (
                  <div
                    key={index}
                    className="rounded-xl border border-gray-200 bg-white hover:border-gray-300 transition-colors p-4"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3 md:gap-4 md:items-end">
                      <div className="md:col-span-3">
                        <label className={labelStyles} htmlFor={`collateral-type-${index}`}>Type</label>
                        <select
                          id={`collateral-type-${index}`}
                          value={row.type}
                          onChange={(e) => updateCollateral(index, 'type', e.target.value)}
                          className={inputStyles}
                          required
                        >
                          <option value="">Select type</option>
                          {COLLATERAL_TYPES.map((t) => (
                            <option key={t.value} value={t.value}>{t.label}</option>
                          ))}
                        </select>
                      </div>

                      <div className="md:col-span-7">
                        <label className={labelStyles} htmlFor={`collateral-desc-${index}`}>Description</label>
                        <input
                          id={`collateral-desc-${index}`}
                          type="text"
                          value={row.description}
                          onChange={(e) => updateCollateral(index, 'description', e.target.value)}
                          placeholder="e.g., 2019 Honda Click, plate ABC-123"
                          className={inputStyles}
                          required
                        />
                      </div>

                      <div className="md:col-span-2">
                        <span className={`${labelStyles} invisible hidden md:block`} aria-hidden="true">Photo</span>
                        <div className="flex md:justify-end items-start gap-2">
                        <input
                          id={`collateral-photo-${index}`}
                          ref={(element) => {
                            collateralFileInputRefs.current[index] = element;
                          }}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => handleCollateralImageUpload(e, index, row)}
                          aria-label={`Upload photo for collateral ${index + 1}`}
                        />
                        {row.document_url && collateralPreviews[row.document_url] ? (
                          <button
                            type="button"
                            onClick={() => collateralFileInputRefs.current[index]?.click()}
                            className="group relative h-28 w-28 shrink-0 overflow-hidden rounded-lg border border-green-200 bg-green-50 transition-colors hover:border-primary"
                            title="Click to change photo"
                            aria-label="Change collateral photo"
                          >
                            <img
                              src={collateralPreviews[row.document_url]}
                              alt="Collateral preview"
                              className="h-full w-full object-cover"
                            />
                            {collateralUploadingIndex === index && (
                              <span className="absolute inset-0 flex items-center justify-center bg-white/70">
                                <Loader2 className="h-5 w-5 animate-spin text-member-green" aria-hidden="true" />
                              </span>
                            )}
                            <span className="absolute bottom-0 inset-x-0 bg-black/60 text-white text-xs font-semibold text-center py-1 opacity-0 group-hover:opacity-100 transition-opacity">
                              Change
                            </span>
                          </button>
                        ) : row.document_url ? (
                          <button
                            type="button"
                            onClick={() => collateralFileInputRefs.current[index]?.click()}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-green-200 bg-green-50 px-2.5 py-2 text-xs font-semibold text-green-700 hover:bg-green-100 transition-colors"
                            title="Change photo"
                          >
                            {collateralUploadingIndex === index ? (
                              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                            )}
                            <span>Attached</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => collateralFileInputRefs.current[index]?.click()}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs font-semibold text-gray-700 hover:border-primary hover:text-member-green transition-colors"
                            title="Upload a photo of this collateral"
                          >
                            {collateralUploadingIndex === index ? (
                              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <ImagePlus className="h-4 w-4" aria-hidden="true" />
                            )}
                            <span>Photo</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => removeCollateral(index)}
                          className="inline-flex items-center justify-center h-9 w-9 rounded-lg border border-gray-200 bg-white text-gray-400 hover:text-red-600 hover:border-red-200 hover:bg-red-50 transition-colors"
                          aria-label="Remove collateral"
                          title="Remove collateral"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {collaterals.length > 0 && (
              <div className="mt-5">
                <button
                  type="button"
                  onClick={addCollateral}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border-2 border-dashed border-gray-300 bg-white px-4 py-3 text-xs font-bold text-gray-600 hover:border-primary hover:text-member-green hover:bg-[#F5FBF0] transition-colors"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" /> Add another collateral
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Section 3: LOAN CONTRACT */}
        <div data-mobile-step="2" className={`${mobileStep === 2 ? 'block' : 'hidden'} mobile-step-transition md:block mt-8 bg-white rounded-lg shadow-md overflow-hidden max-w-6xl mx-auto w-full`}>
          <div className={sectionHeader}>
            <span className="bg-white text-primary-deep rounded-full w-6 h-6 flex items-center justify-center text-sm">3</span>
            LOAN CONTRACT
          </div>
          <div className="p-4 sm:p-6 lg:p-8 text-sm text-gray-800">
            
            {/* Form paragraph with inline inputs */}
            <div className="leading-[3.5rem]">
              I, 
              <input
                type="text"
                name="borrower_name"
                value={`${formData.first_name} ${formData.middle_name} ${formData.surname}`.trim()}
                readOnly
                tabIndex={-1}
                aria-readonly
                title="Auto-filled from your name fields."
                className="border border-gray-200 rounded-md px-3 py-1.5 outline-none bg-gray-100 text-gray-600 text-sm mx-2 w-full sm:w-72 inline-block align-middle cursor-not-allowed select-text"
              />
              bind myself to pay <strong>Tubungan Teachers' Multi Purpose Cooperative (TTMPC)</strong> the amount of 
              <input
                type="text"
                name="loan_amount_words"
                value={formData.loan_amount_words}
                readOnly
                tabIndex={-1}
                aria-readonly
                title="Auto-generated from the entered loan amount."
                className="border border-gray-200 rounded-md px-3 py-1.5 outline-none bg-gray-100 text-gray-600 text-sm mx-2 w-full sm:w-56 inline-block align-middle cursor-not-allowed select-text"
              />
              
              <br className="hidden md:block" />

              <div className="inline-flex items-center relative mr-2 align-middle leading-none">
                <input
                  type="text"
                  value={formData.loan_amount_numeric ? Number(formData.loan_amount_numeric).toLocaleString('en-PH') : ''}
                  readOnly
                  aria-label="Loan amount"
                  className="border border-gray-200 rounded-md px-3 py-1.5 outline-none bg-gray-100 text-gray-600 text-sm transition-all w-full sm:w-48"
                />
              </div>
              from <span className="text-blue-600 font-medium">my monthly salary every month OR from my monthly income </span>
              and until the loan is fully paid.
              
              <br className="hidden md:block" />

              <span className="inline-block mt-4">
                I hereby agree that should I resign or be terminated from my employment with 
                <input 
                  type="text" 
                  name="employer_name" 
                  value={formData.employer_name} 
                  onChange={handleChange} 
                  className="border border-gray-300 rounded-md px-3 py-1.5 focus:ring-2 focus:ring-primary outline-none bg-white text-sm transition-all mx-2 w-full sm:w-[22rem] inline-block align-middle" 
                />
                the outstanding balance of my loan shall be paid
              </span>
              
              <br />
              
              <span className="block mt-2 leading-normal">
                through: (1) deduction from share capital; (2) by my co-makers; (3) value ofcollateral (if there is any); (4) deduction from any benefit from employment.
              </span>
            </div>

            {/* IDs section */}
            <div className="flex flex-wrap gap-6 mt-8">
              <div className="w-full sm:w-64">
                <label className={labelStyles}>Valid ID/Gov't. Issued ID <span className="text-red-500">*</span></label>
                <input type="text" name="borrower_id_type" value={formData.borrower_id_type} readOnly tabIndex={-1} aria-readonly title="Auto-filled from your member profile and cannot be edited here." className={lockedInputStyles} />
              </div>
              <div className="w-full sm:w-64">
                <label className={labelStyles}>ID Number <span className="text-red-500">*</span></label>
                <input type="text" name="borrower_id_number" value={formData.borrower_id_number} readOnly tabIndex={-1} aria-readonly title="Auto-filled from your member profile and cannot be edited here." className={lockedInputStyles} />
              </div>
            </div>

          </div>
        </div>
        {/* Section 4: ADDITIONAL INFORMATION */}
        <div data-mobile-step="2" className={`${mobileStep === 2 ? 'block' : 'hidden'} mobile-step-transition md:block mt-8 bg-white rounded-lg shadow-md overflow-hidden max-w-6xl mx-auto w-full`}>
          <div className={sectionHeader}>
            <span className="bg-white text-primary-deep rounded-full w-6 h-6 flex items-center justify-center text-sm">4</span>
            BORROWER'S ADDITIONAL INFORMATION
          </div>
          <div className="p-4 sm:p-6 lg:p-8 grid grid-cols-1 md:grid-cols-2 gap-y-8 gap-x-6 md:gap-6">
            <div><label className={labelStyles}>Email Address <span className="text-red-500">*</span></label><input type="email" name="user_email" value={formData.user_email} onChange={handleChange} className={inputStyles} required /></div>
            <div><label className={labelStyles}>Mobile / Tel No. <span className="text-red-500">*</span></label><input type="text" name="mobile_tel_no" value={formData.contact_no} onChange={handleChange} className={inputStyles} /></div>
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

        <div data-mobile-step="3" className={`${mobileStep === 3 ? 'block' : 'hidden'} mobile-step-transition md:hidden mt-8 max-w-6xl mx-auto w-full rounded-lg border border-gray-200 bg-white p-4 shadow-sm`}>
          <h2 className="text-base font-bold text-gray-900">Review your application</h2>
          <p className="mt-1 text-xs text-gray-500">Check each section below before submitting. Tap Edit to go back and make changes.</p>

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
                ['Loan Amount', formData.loan_amount_numeric ? formatCurrency(formData.loan_amount_numeric) : ''],
                ['Purpose', formData.loan_purpose === 'Others' ? formData.loan_purpose_other : formData.loan_purpose],
                ['Term', formData.loan_term_months ? `${formData.loan_term_months} months` : ''],
                ['Monthly Amortization', formData.monthly_amortization ? formatCurrency(formData.monthly_amortization) : ''],
              ],
            },
            {
              step: 2,
              title: 'Requirements & Details',
              rows: [
                ['Valid ID', formData.borrower_id_type],
                ['ID Number', formData.borrower_id_number],
                ['Email', formData.user_email],
                ['Mobile / Tel No.', formData.mobile_tel_no],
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
          <button
            type="submit"
            disabled={loading || printing || exceedsCeiling || (!isRevisionEdit && renewalBlocked) || eligibilityFailed || stressIndexExceeded}
            className="mt-5 w-full rounded bg-primary-deep px-6 py-2.5 text-sm font-bold text-white transition-colors hover:bg-member-green disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? "Processing..." : "Submit Application"}
          </button>
        </div>

        <MobileFormStepper steps={mobileSteps} currentStep={mobileStep} onStepChange={handleMobileStepChange} onNext={goToNextMobileStep} onPrevious={() => setMobileStep((step) => Math.max(step - 1, 0))} />

        <div className="hidden md:block mt-8 max-w-6xl mx-auto w-full mb-8 px-3 sm:px-0">
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button 
            type="button" 
            onClick={handlePrintPdf}
            disabled={printing || loading || pdfNotReady}
            className="w-full border border-primary text-primary-deep px-6 py-2 rounded hover:bg-[#E9F7DE] transition-colors font-bold disabled:opacity-50 cursor-pointer sm:w-auto"
          >
            {printing ? "Preparing PDF..." : "Print PDF"}
          </button>
          <button
            type="submit"
            disabled={loading || printing || exceedsCeiling || (!isRevisionEdit && renewalBlocked) || eligibilityFailed || stressIndexExceeded}
            title={
              submissionBlockMessage
            }
            className="w-full bg-primary-deep text-white px-6 py-2 rounded hover:bg-member-green transition-colors font-bold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer sm:w-auto"
          >
            {loading ? "Processing..." : "Submit Application"}
          </button>
          </div>
        </div>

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
                  <div className="flex items-center justify-between">
                    <span className="text-gray-500">Total Amortization / Month</span>
                    <span className="font-semibold text-gray-900">{formatCurrency(formData.monthly_amortization)}</span>
                  </div>
                </div>
                {feeBreakdown && (
                  <LoanDeductionsCard
                    loan={feeBreakdown}
                    isRenewal={String(formData.application_type || '').toLowerCase() === 'renewal'}
                    className="mt-4"
                  />
                )}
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

export default Consolidated_Loan;