import React, { useEffect, useMemo, useState, useRef } from 'react';
import QuickReasons from "../../components/QuickReasons";
import { QUICK_REASONS } from "../../utils/quickReasons";
import { useRealtimeVersion } from "../../hooks/useRealtimeRefetch";
import { RT } from "../../lib/realtimeSync";
import { useParams, useNavigate } from 'react-router-dom';
import {
  ArrowLeft, Building2, MapPin, Award, Phone, Calendar, Mail, X, Check,
  Download, User, Users, Contact, Briefcase,
  CheckCircle2, AlertCircle, Wallet,
} from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { supabase } from '../../supabaseClient';
import { formatTinNumber } from '../../LOANFORMS/tinFormat';
import { authHeaders } from '../../utils/authHeaders';

const MemberApprovalDetails = () => {
  const { id } = useParams();
  const navigate = useNavigate();

  // Modal State
  const [activeModal, setActiveModal] = useState(null); // 'revise', 'proceed', or null
  const [remarks, setRemarks] = useState('');
  const [memberRow, setMemberRow] = useState(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState('');
  const [notifying, setNotifying] = useState(false);
  const [notifyMessage, setNotifyMessage] = useState('');
  const [paymentStatus, setPaymentStatus] = useState(null);
  // Former members who were closed out (Part C) and match this applicant by
  // name (+ date of birth when both have one). Information for the BOD only.
  const [returningMatches, setReturningMatches] = useState([]);
  const [paymentStatusLoading, setPaymentStatusLoading] = useState(false);
  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000';

  const rtVersion = useRealtimeVersion(RT.MEMBERS);
  const rtSeen = useRef(rtVersion);
  useEffect(() => {
    const silent = rtSeen.current !== rtVersion;
    rtSeen.current = rtVersion;
    const fetchMemberDetails = async () => {
      if (!silent) setLoading(true);
      if (!silent) setFetchError('');

      const { data, error } = await supabase
        .from('member_applications')
        .select('*')
        .eq('application_id', id)
        .maybeSingle();

      if (error) {
        setFetchError(error.message || 'Unable to fetch member details.');
        setMemberRow(null);
        if (!silent) setLoading(false);
        return;
      }

      setMemberRow(data || null);
      if (!silent) setLoading(false);
    };

    fetchMemberDetails();
  }, [id, rtVersion]);

  // Fetch membership payment + paid-up capital verification status from backend
  const rtVersionPay = useRealtimeVersion(RT.MEMBERS);
  const rtSeenPay = useRef(rtVersionPay);
  useEffect(() => {
    const silent = rtSeenPay.current !== rtVersionPay;
    rtSeenPay.current = rtVersionPay;
    if (!id) return;
    let cancelled = false;
    (async () => {
      if (!silent) setPaymentStatusLoading(true);
      try {
        const res = await fetch(
          `${apiBaseUrl}/api/bod/membership-approval/${encodeURIComponent(id)}/payment-status`,
          { headers: { Accept: 'application/json' } }
        );
        const payload = await res.json().catch(() => ({}));
        if (!cancelled && res.ok && payload?.success) {
          setPaymentStatus(payload.data || null);
        }
      } catch (_err) {
        if (silent) return;
        // Non-fatal — UI will simply show "unknown" status
      } finally {
        if (!silent) if (!cancelled) setPaymentStatusLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, apiBaseUrl, rtVersionPay]);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const res = await fetch(
          `${apiBaseUrl}/api/bod/membership-approval/${encodeURIComponent(id)}/returning-member`,
          { headers: { Accept: 'application/json', Authorization: `Bearer ${session?.access_token || ''}` } }
        );
        const payload = await res.json().catch(() => ({}));
        if (!cancelled && res.ok && payload?.success) setReturningMatches(payload.data || []);
      } catch {
        // Informational only; no note when the check can't run.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, apiBaseUrl]);

  const formatDate = (value) => {
    if (!value) return '-';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '-';

    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const normalizeStatus = (value) => {
    const normalized = (value || '').toString().trim().toLowerCase();
    if (normalized === 'pending') return 'Pending';
    if (normalized === 'rejected') return 'Rejected';
    if (normalized === 'approved') return 'Approved';
    if (normalized === '1st training' || normalized === 'first training' || normalized === 'training 1' || normalized === 'training') return 'Training';
    if (normalized === '2nd training' || normalized === 'second training' || normalized === 'training 2') return 'Official Member';
    if (normalized === 'official member' || normalized === 'member') return 'Official Member';
    return value || 'Pending';
  };

  const member = useMemo(() => {
    if (!memberRow) return null;

    const resolvedTin = String(
      memberRow.tin_number ?? memberRow.tin_no ?? memberRow.tin ?? ''
    ).trim();
    const formattedTin = formatTinNumber(resolvedTin);

    const fullName = [memberRow.first_name, memberRow.middle_name, memberRow.surname]
      .map((part) => (part || '').trim())
      .filter(Boolean)
      .join(' ');

    // Calculate age if date of birth is available
    let age = 'N/A';
    if (memberRow.date_of_birth) {
      const birthDate = new Date(memberRow.date_of_birth);
      const diff = Date.now() - birthDate.getTime();
      age = `${Math.abs(new Date(diff).getUTCFullYear() - 1970)} Years Old`;
    }

    return {
      id: memberRow.application_id,
      name: fullName || memberRow.full_name || 'Unnamed Applicant',
      status: normalizeStatus(memberRow.application_status),
      date: formatDate(memberRow.created_at),
      
      // Personal Information
      surname: memberRow.surname || 'N/A',
      firstName: memberRow.first_name || 'N/A',
      middleName: memberRow.middle_name || 'N/A',
      gender: memberRow.gender || 'N/A',
      civilStatus: memberRow.civil_status || 'N/A',
      dob: formatDate(memberRow.date_of_birth) || 'N/A',
      age: memberRow.age ? `${memberRow.age} Years Old` : age,
      birthPlace: memberRow.place_of_birth || 'N/A',
      citizenship: memberRow.citizenship || 'Filipino',
      religion: memberRow.religion || 'N/A',
      heightWeight: `${memberRow.height || '-'} cm / ${memberRow.weight || '-'} kg`,
      bloodType: memberRow.blood_type || 'N/A',
      tin: formattedTin || 'N/A',

      // Family Information
      maidenName: memberRow.maiden_name || 'N/A',
      spouseName: memberRow.spouse_name || 'N/A',
      spouseOccupation: memberRow.spouse_occupation || 'N/A',
      dependents: memberRow.dependents_count || '0',

      // Contact & Address
      address: memberRow.permanent_address || 'N/A',
      contact: memberRow.contact_number || 'N/A',
      email: memberRow.email || 'N/A',

      // Educational & Employment
      education: memberRow.educational_attainment || 'N/A',
      occupation: memberRow.occupation || 'N/A',
      position: memberRow.position || 'N/A',
      annualIncome: memberRow.annual_income || 'N/A',
      otherIncomeSource: memberRow.other_income || 'N/A',
      
      reason: memberRow.rejection_reason || memberRow.remarks || '-',
      row: memberRow,
    };
  }, [memberRow]);

  // jsPDF's built-in Helvetica font has no ₱ (U+20B1) glyph — it silently
  // substitutes a fallback character, which is why exported PDFs would show
  // "±" wherever a peso amount belongs. Use "PHP " for anything written into
  // the PDF instead. Same pattern already used in Reports.jsx and
  // Member_StatementOfAccount.jsx's PDF exports.
  const formatCurrencyPdf = (value) => {
    const num = Number(value);
    if (!Number.isFinite(num)) return 'N/A';
    return `PHP ${num.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  const handleExportPdf = () => {
    if (!member) return;

    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const margin = 14;

    // Header bar
    doc.setFillColor(29, 96, 33);
    doc.rect(0, 0, pageW, 28, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(16);
    doc.setFont('helvetica', 'bold');
    doc.text('TTMPC — Membership Application', pageW / 2, 12, { align: 'center' });
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text("Tubungan Teachers' Multi-Purpose Cooperative", pageW / 2, 19, { align: 'center' });
    doc.text(`Generated: ${new Date().toLocaleString('en-PH')}`, pageW / 2, 25, { align: 'center' });

    let y = 36;

    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(29, 96, 33);
    doc.text(member.name, margin, y);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(80, 80, 80);
    doc.text(`Status: ${member.status}`, pageW - margin, y, { align: 'right' });
    y += 6;
    doc.text(`Reference: ${member.id}   •   Submitted: ${member.date}`, margin, y);
    y += 8;

    // Renders one "Field / Value" section table, adding a page break first
    // if the section header wouldn't fit above the bottom margin.
    const section = (title, rows) => {
      if (y > pageH - 40) {
        doc.addPage();
        y = 20;
      }
      doc.setFontSize(10);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(29, 96, 33);
      doc.text(title.toUpperCase(), margin, y);
      y += 4;

      autoTable(doc, {
        startY: y,
        body: rows,
        theme: 'grid',
        styles: { fontSize: 9, cellPadding: 4, textColor: [30, 41, 59] },
        columnStyles: {
          0: { fontStyle: 'bold', cellWidth: 55, textColor: [90, 90, 90] },
          1: { cellWidth: 'auto' },
        },
        margin: { left: margin, right: margin },
      });

      y = doc.lastAutoTable.finalY + 10;
    };

    section('Personal Information', [
      ['Surname', member.surname],
      ['First Name', member.firstName],
      ['Middle Name', member.middleName],
      ['Gender', member.gender],
      ['Civil Status', member.civilStatus],
      ['Date of Birth', member.dob],
      ['Age', member.age],
      ['Place of Birth', member.birthPlace],
      ['Citizenship', member.citizenship],
      ['Religion', member.religion],
      ['Height / Weight', member.heightWeight],
      ['Blood Type', member.bloodType],
      ['Tax Identification Number (TIN)', member.tin],
    ]);

    section('Family Information', [
      ['Maiden Name', member.maidenName],
      ['Name of Spouse', member.spouseName],
      ["Spouse's Occupation", member.spouseOccupation],
      ['Number of Dependents', member.dependents],
    ]);

    section('Contact & Address Details', [
      ['Permanent Address', member.address],
      ['Contact Number', member.contact],
      ['Email Address', member.email],
    ]);

    section('Educational & Employment Information', [
      ['Educational Attainment', member.education],
      ['Occupation / Income Source', member.occupation],
      ['Position', member.position],
      ['Annual Income', formatCurrencyPdf(member.annualIncome)],
      ['Other Source of Income', member.otherIncomeSource],
    ]);

    if (member.status === 'Training' && paymentStatus) {
      const requiredPaidUp = Number(paymentStatus.required_paid_up_capital ?? 20000);
      const currentPaidUp = Number(paymentStatus.paid_up_capital_amount ?? 0);
      section('Payment Verification', [
        ['Membership Fee', paymentStatus.membership_fee_paid ? 'Paid' : 'Unpaid'],
        [
          'Initial Paid-Up Capital',
          `${formatCurrencyPdf(currentPaidUp)} / ${formatCurrencyPdf(requiredPaidUp)}`,
        ],
      ]);
    }

    const safeName = (member.name || 'applicant').replace(/[^a-z0-9]+/gi, '_');
    doc.save(`Membership_Application_${safeName}_${member.id}.pdf`);
  };

  const getProceedConfig = (status) => {
    if (status === 'Pending') return { title: 'Proceed to Training', nextStatus: 'Training', button: 'Proceed to Training' };
    if (status === 'Training') return { title: 'Mark as Official Member', nextStatus: 'Official Member', button: 'Confirm & Complete' };
    return null;
  };

  const proceedConfig = member ? getProceedConfig(member.status) : null;

  const closeModal = () => {
    if (notifying) return;
    setActiveModal(null);
    setRemarks('');
    setActionError('');
    setNotifyMessage('');
  };

  const sendResendEmail = async (nextStatus) => {
    if (!member?.email || member.email === 'N/A') {
      throw new Error('Member email is missing.');
    }

    let response;
    try {
      response = await fetch(`${apiBaseUrl}/api/send-status-email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify({
          to_email: member.email,
          member_name: member.name,
          status: nextStatus,
          remarks: remarks.trim() || null,
          application_id: memberRow?.application_id || null,
        }),
      });
    } catch (_networkError) {
      throw new Error('Failed to fetch email API. Make sure backend is running at VITE_API_BASE_URL.');
    }

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData?.detail || errorData?.message || 'Email API request failed.');
    }
  };

  const ensurePmesScheduleConfigured = async () => {
    const bearerHeaders = await authHeaders();
    let response;
    try {
      response = await fetch(`${apiBaseUrl}/api/bod/pmes-schedule`, {
        headers: { ...bearerHeaders, Accept: 'application/json' },
      });
    } catch {
      throw new Error('Unable to verify the PMES schedule. Please try again.');
    }

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(result?.detail || 'Unable to verify the PMES schedule.');
    }
    if (!result?.schedule?.schedule_date || !result?.schedule?.start_time || !result?.schedule?.venue) {
      throw new Error('Set the shared PMES schedule from the Pending tab before proceeding to Training.');
    }
  };

  const applyStatusUpdate = async (nextStatus) => {
    if (!memberRow) return;

    if (nextStatus === 'For Revision' && !remarks.trim()) {
      setActionError('Revision instructions are required before sending for revision.');
      return;
    }

    if (nextStatus === 'Official Member') {
      setSaving(true);
      setActionError('');
      setNotifying(true);

      try {
        setNotifyMessage('Finalizing membership and generating membership ID...');

        const { data: authData, error: authError } = await supabase.auth.getUser();
        if (authError || !authData?.user?.id) {
          throw new Error('Unable to verify confirmer account. Please sign in again.');
        }

        const response = await fetch(`${apiBaseUrl}/api/confirm-membership`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
          },
          body: JSON.stringify({
            application_id: memberRow.application_id,
            confirmed_by_user_id: authData.user.id,
          }),
        });

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(errorData?.detail || 'Unable to finalize membership.');
        }

        const result = await response.json().catch(() => ({}));
        const generatedMembershipId = result?.data?.membership_id || 'TTMPC_M_#####';

        setNotifyMessage(`Membership created successfully. ID: ${generatedMembershipId}. Returning to member approvals...`);
        setTimeout(() => {
          setSaving(false);
          setNotifying(false);
          closeModal();
          navigate('/member-approvals');
        }, 1500);
      } catch (error) {
        setSaving(false);
        setNotifying(false);
        setActionError(error.message || 'Unable to finalize membership.');
      }

      return;
    }

    if (nextStatus === 'Training') {
      setSaving(true);
      setActionError('');
      try {
        await ensurePmesScheduleConfigured();
      } catch (error) {
        setActionError(error.message || 'Unable to verify the PMES schedule.');
        setSaving(false);
        return;
      }
    }

    setSaving(true);
    setActionError('');

    const payload = {
      application_status: nextStatus,
    };

    if (remarks.trim()) {
      payload.remarks = remarks.trim();
    }

    const { data, error } = await supabase
      .from('member_applications')
      .update(payload)
      .eq('application_id', memberRow.application_id)
      .select('*')
      .maybeSingle();

    if (error) {
      setActionError(error.message || 'Unable to update application status.');
      setSaving(false);
      return;
    }

    if (data) {
      setMemberRow(data);
    }

    setSaving(false);
    setNotifying(true);
    try {
      setNotifyMessage('Sending email notification...');
      await sendResendEmail(nextStatus);
      setNotifyMessage('Email notification sent. Returning to member approvals...');
    } catch (emailError) {
      console.error(emailError);
      setNotifyMessage(`Status updated, but email failed: ${emailError.message}`);
    }

    setTimeout(() => {
      setNotifying(false);
      closeModal();
      navigate('/member-approvals');
    }, 1500);
  };

  // Reusable Component for Data Fields
  const InfoField = ({ label, value, isGreen }) => (
    <div className="flex flex-col">
      <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">
        {label}
      </span>
      <span className={`text-sm font-semibold ${isGreen ? 'text-green-700 tracking-widest' : 'text-gray-800'}`}>
        {value}
      </span>
    </div>
  );

  // Reusable Component for Section Cards
  const SectionCard = ({ icon: Icon, title, children }) => (
    <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden mb-6">
      <div className="px-6 py-4 border-b border-gray-50 flex items-center bg-gray-50/50">
        <Icon className="w-5 h-5 text-[#1a4a2f] mr-2" />
        <h2 className="text-sm font-bold text-[#1a4a2f]">{title}</h2>
      </div>
      <div className="p-6">
        {children}
      </div>
    </div>
  );

  if (loading) {
    return (
      <div className="p-8 bg-gray-50 min-h-screen">
        <button 
          onClick={() => navigate('/member-approvals')}
          className="flex items-center text-sm text-[#1a4a2f] font-semibold mb-4 hover:underline"
        >
          <ArrowLeft className="w-4 h-4 mr-2" /> Back to Member Approvals
        </button>
        <h1 className="text-3xl font-bold text-[#1a4a2f] mb-8">Loading member details...</h1>
      </div>
    );
  }

  if (!member) {
    return (
      <div className="p-8 bg-gray-50 min-h-screen">
        <button 
          onClick={() => navigate('/member-approvals')}
          className="flex items-center text-sm text-[#1a4a2f] font-semibold mb-4 hover:underline"
        >
          <ArrowLeft className="w-4 h-4 mr-2" /> Back to Member Approvals
        </button>
        <h1 className="text-3xl font-bold text-[#1a4a2f] mb-8">Member Not Found</h1>
        <p>{fetchError || `The member with ID ${id} could not be found.`}</p>
      </div>
    );
  }

  return (
    <div className="animate-page-in p-8 bg-gray-50 min-h-screen relative max-w-7xl mx-auto">
 
      <button 
        onClick={() => navigate('/member-approvals')}
        className="flex items-center text-sm text-[#1a4a2f] font-semibold mb-6 hover:underline"
      >
        <ArrowLeft className="w-4 h-4 mr-2" /> Back to Member Approvals
      </button>

      {/* --- HEADER --- */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4">
        <div>
          <div className="flex items-center gap-4 mb-2">
            <h1 className="text-3xl font-black text-gray-900">{member.name}</h1>
            <span className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider ${
                member.status === 'Pending' ? 'bg-orange-100 text-orange-600' :
                member.status === 'Official Member' || member.status === 'Approved' ? 'bg-green-100 text-green-700' :
                member.status === 'Training' ? 'bg-blue-100 text-blue-700' :
                'bg-red-100 text-red-700'
              }`}>
              • {member.status}
            </span>
          </div>
          <div className="text-sm text-gray-500 font-medium">
            Application Submitted: <span className="text-gray-900">{member.date}</span> • Ref: <span className="text-gray-900">{member.id}</span>
          </div>
        </div>
        <button
          onClick={handleExportPdf}
          className="flex items-center gap-2 px-4 py-2 border border-gray-200 bg-white text-gray-700 font-semibold rounded-lg text-sm shadow-sm hover:bg-gray-50 transition-colors cursor-pointer"
        >
          <Download className="w-4 h-4 " /> Export Application as PDF
        </button>
      </div>

      {returningMatches.length > 0 ? (
        <div className="mb-6 flex gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div>
            <p className="font-bold">Possible returning member</p>
            {returningMatches.map((m) => (
              <p key={m.membership_id} className="mt-0.5">
                Matches former member <b>{m.name}</b> ({m.membership_id}), closed {formatDate(m.closed_at)}
                {m.resolution_no ? ` · resolution ${m.resolution_no}` : ''}
                {m.date_of_birth_matches ? ' · same date of birth' : ' · name only — date of birth not on file'}.
              </p>
            ))}
            <p className="mt-1 text-xs text-amber-800">For your information only — approve or decline as usual. A returning member gets a new membership ID.</p>
          </div>
        </div>
      ) : null}

      {/* --- PERSONAL INFORMATION --- */}
      <SectionCard icon={User} title="Personal Information">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-y-8 gap-x-12">
          <InfoField label="Surname" value={member.surname} />
          <InfoField label="First Name" value={member.firstName} />
          <InfoField label="Middle Name" value={member.middleName} />
          
          <InfoField label="Gender" value={member.gender} />
          <InfoField label="Civil Status" value={member.civilStatus} />
          <InfoField label="Date of Birth" value={member.dob} />
          
          <InfoField label="Age" value={member.age} />
          <InfoField label="Place of Birth" value={member.birthPlace} />
          <InfoField label="Citizenship" value={member.citizenship} />
          
          <InfoField label="Religion" value={member.religion} />
          <InfoField label="Height / Weight" value={member.heightWeight} />
          <InfoField label="Blood Type" value={member.bloodType} />
          
          <div className="md:col-span-3">
            <InfoField label="Tax Identification Number (TIN)" value={member.tin} isGreen={true} />
          </div>
        </div>
      </SectionCard>

      {/* --- FAMILY INFORMATION --- */}
      <SectionCard icon={Users} title="Family Information">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-y-8 gap-x-12">
          <InfoField label="Maiden Name (If Applicable)" value={member.maidenName} />
          <InfoField label="Name of Spouse" value={member.spouseName} />
          <InfoField label="Spouse's Occupation" value={member.spouseOccupation} />
          <InfoField label="Number of Dependents" value={member.dependents} />
        </div>
      </SectionCard>

      {/* --- CONTACT & ADDRESS DETAILS --- */}
      <SectionCard icon={Contact} title="Contact & Address Details">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-y-8 gap-x-12">
          <div className="md:col-span-2">
            <InfoField label="Permanent Address" value={member.address} />
          </div>
          <InfoField label="Contact Number" value={member.contact} />
          <div className="flex flex-col">
             <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">
               Email Address
             </span>
             <a href={`mailto:${member.email}`} className="text-sm font-semibold text-[#1a4a2f] underline decoration-1 underline-offset-2">
               {member.email}
             </a>
          </div>
        </div>
      </SectionCard>

      {/* --- EDUCATIONAL & EMPLOYMENT INFORMATION --- */}
      <SectionCard icon={Briefcase} title="Educational & Employment Information">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-y-8 gap-x-12">
          <InfoField label="Educational Attainment" value={member.education} />
          <InfoField label="Occupation / Income Source" value={member.occupation} />
          <InfoField label="Position" value={member.position} />
          <InfoField label="Annual Income" value={`₱ ${member.annualIncome}`} />
          <div className="md:col-span-2">
            <InfoField label="Other Source of Income" value={member.otherIncomeSource} />
          </div>
        </div>
      </SectionCard>

      {/* --- PAYMENT VERIFICATION (only shown during Training step) --- */}
      {member.status === 'Training' && (() => {
        const isFinalApprovalStep = proceedConfig?.nextStatus === 'Official Member';
        const feePaid = !!paymentStatus?.membership_fee_paid;
        const paidUpOk = !!paymentStatus?.paid_up_capital_satisfied;
        const requiredFee = Number(paymentStatus?.required_membership_fee ?? 200);
        const requiredPaidUp = Number(paymentStatus?.required_paid_up_capital ?? 20000);
        const currentPaidUp = Number(paymentStatus?.paid_up_capital_amount ?? 0);
        const gateMet = feePaid && paidUpOk;

        return (
          <div className="bg-white p-6 rounded-xl border border-gray-100 shadow-sm mt-8">
            <h2 className="flex items-center text-sm font-bold text-[#1a4a2f] mb-4">
              <Wallet className="w-4 h-4 mr-2" /> Payment Verification
              {paymentStatusLoading && (
                <span className="ml-3 text-[10px] uppercase tracking-wider text-gray-400">Checking...</span>
              )}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div
                className={`rounded-lg border p-4 ${
                  feePaid ? 'border-green-200 bg-green-50' : 'border-amber-200 bg-amber-50'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    Membership Fee (₱{requiredFee.toLocaleString('en-PH', { minimumFractionDigits: 2 })})
                  </span>
                  {feePaid ? (
                    <CheckCircle2 className="w-4 h-4 text-green-700" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-amber-600" />
                  )}
                </div>
                <p className={`text-sm font-bold ${feePaid ? 'text-green-700' : 'text-amber-700'}`}>
                  {feePaid ? 'Paid' : 'Unpaid'}
                </p>
                {feePaid && paymentStatus?.membership_fee_payment?.payment_id && (
                  <p className="text-[10px] text-gray-500 mt-1">
                    Receipt: {paymentStatus.membership_fee_payment.payment_id}
                  </p>
                )}
              </div>
              <div
                className={`rounded-lg border p-4 ${
                  paidUpOk ? 'border-green-200 bg-green-50' : 'border-amber-200 bg-amber-50'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    Initial Paid-Up Capital
                  </span>
                  {paidUpOk ? (
                    <CheckCircle2 className="w-4 h-4 text-green-700" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-amber-600" />
                  )}
                </div>
                <p className={`text-sm font-bold ${paidUpOk ? 'text-green-700' : 'text-amber-700'}`}>
                  ₱{currentPaidUp.toLocaleString('en-PH', { minimumFractionDigits: 2 })}{' '}
                  <span className="text-xs font-normal text-gray-500">
                    / ₱{requiredPaidUp.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
                  </span>
                </p>
                {paymentStatus?.paid_up_capital_payment?.payment_id && (
                  <p className="text-[10px] text-gray-500 mt-1">
                    Receipt: {paymentStatus.paid_up_capital_payment.payment_id}
                  </p>
                )}
              </div>
            </div>
            {isFinalApprovalStep && !gateMet && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                Final approval is blocked until both the Membership Fee and Initial Paid-Up Capital are
                satisfied. The Cashier can record the Membership Fee under the Membership Payments module.
              </div>
            )}
          </div>
        );
      })()}

      {/* --- BOTTOM ACTION BUTTONS --- */}
      <div className="flex flex-wrap justify-end gap-4 mt-8 bg-white p-6 rounded-xl border border-gray-100 shadow-sm">
        <button
          onClick={() => setActiveModal('revise')}
          disabled={saving || member.status === 'Official Member'}
          className="flex items-center text-[#D97706] bg-yellow-50 border border-yellow-200 hover:bg-yellow-100 transition-colors font-bold rounded-lg px-6 py-2.5 text-sm"
        >
          Return for Revision
        </button>

        {proceedConfig && (() => {
          const isFinalApprovalStep = proceedConfig.nextStatus === 'Official Member';
          const gateMet =
            !!paymentStatus?.membership_fee_paid && !!paymentStatus?.paid_up_capital_satisfied;
          const disabled = saving || (isFinalApprovalStep && !gateMet);
          return (
            <button
              onClick={() => setActiveModal('proceed')}
              disabled={disabled}
              title={
                isFinalApprovalStep && !gateMet
                  ? 'Membership Fee and Initial Paid-Up Capital must both be satisfied before approval.'
                  : undefined
              }
              className={`flex items-center text-white font-bold rounded-lg px-6 py-2.5 text-sm shadow-sm transition-colors ${
                disabled
                  ? 'bg-gray-300 cursor-not-allowed'
                  : 'bg-[#1a4a2f] hover:bg-[#123622]'
              }`}
            >
              <Check className="w-4 h-4 mr-2" strokeWidth={2.5} /> {proceedConfig.button}
            </button>
          );
        })()}
      </div>


      {/* --- MODALS OVERLAY (Untouched functionality) --- */}
      {activeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg p-6 relative animate-in fade-in zoom-in-95 duration-200">
            
            <button 
              onClick={closeModal} 
              disabled={notifying}
              className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>

            {activeModal === 'revise' && (
              <>
                <h3 className="text-xl font-bold text-gray-900 mb-4">Return for Revision</h3>
                <p className="text-sm text-gray-600 mb-6">
                  Please specify the corrections or additional information required from <span className="font-bold text-gray-900">{member.name}</span>.
                </p>
                
                <div className="mb-6">
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    Revision instructions <span className="text-red-500">*</span>
                  </label>
                  <QuickReasons
                    reasons={QUICK_REASONS.membershipRevision}
                    value={remarks}
                    onChange={setRemarks}
                  />
                  <textarea 
                    rows="4"
                    className="w-full border border-gray-300 rounded-lg p-3 text-sm focus:ring-2 focus:ring-member-green focus:border-member-green outline-none"
                    placeholder="Enter the detailed reason for revision or specific instructions for the user..."
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                  ></textarea>
                </div>
              </>
            )}

            {activeModal === 'proceed' && (
              <>
                <h3 className="text-xl font-bold text-gray-900 mb-4">{proceedConfig?.title || 'Proceed'}</h3>
                <p className="text-sm text-gray-600 mb-8">
                  You are about to move <span className="font-bold text-gray-900">{member.name}</span> to <span className="font-bold text-gray-900">{proceedConfig?.nextStatus || 'the next stage'}</span>. Proceed?
                </p>
              </>
            )}

            {actionError && (
              <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {actionError}
              </div>
            )}

            {notifying && (
              <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
                {notifyMessage}
              </div>
            )}

            <div className="mb-8">
              <h4 className="text-[10px] font-bold text-green-700 uppercase tracking-wider mb-3">Notification Options</h4>
              <p className="text-sm text-gray-700">The applicant will be notified of this decision by email.</p>
            </div>

            <div className="flex justify-center gap-3 mt-4">
              <button 
                onClick={closeModal}
                disabled={notifying}
                className="px-6 py-2.5 rounded-lg border border-gray-300 text-gray-700 font-medium text-sm hover:bg-gray-50 transition-colors w-1/2"
              >
                Cancel
              </button>
              
              {activeModal === 'revise' && (
                <button
                  onClick={() => applyStatusUpdate('For Revision')}
                  disabled={saving || notifying}
                  className="px-6 py-2.5 rounded-lg bg-[#F59E0B] hover:bg-amber-600 text-white font-medium text-sm transition-colors w-1/2 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : notifying ? 'Sending Email...' : 'Send for Revision'}
                </button>
              )}
              {activeModal === 'proceed' && (
                <button
                  onClick={() => proceedConfig && applyStatusUpdate(proceedConfig.nextStatus)}
                  disabled={saving || notifying || !proceedConfig}
                  className="px-6 py-2.5 rounded-lg bg-[#1a4a2f] hover:bg-[#123622] text-white font-medium text-sm transition-colors w-1/2 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : notifying ? 'Sending Email...' : (proceedConfig?.button || 'Confirm')}
                </button>
              )}
            </div>

          </div>
        </div>
      )}

    </div>
  );
};

export default MemberApprovalDetails;