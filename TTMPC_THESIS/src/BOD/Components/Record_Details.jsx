import React, { useEffect, useState, useRef } from "react";
import { useRealtimeVersion } from "../../hooks/useRealtimeRefetch";
import { RT } from "../../lib/realtimeSync";
import { useNavigate, useParams } from "react-router-dom";
import { ChevronLeft, Pencil, Save, X } from 'lucide-react';
import { authHeaders } from "../../utils/authHeaders";
import { invalidateCache } from "../../utils/pageCache";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";

const PROFILE_SECTIONS = [
  {
    title: "Personal information",
    fields: [
      { key: "surname", label: "Surname", required: true },
      { key: "first_name", label: "First Name", required: true },
      { key: "middle_name", label: "Middle Name" },
      { key: "maiden_name", label: "Maiden Name" },
      { key: "date_of_birth", label: "Date of Birth", type: "date", required: true },
      { key: "place_of_birth", label: "Place of Birth" },
      { key: "gender", label: "Gender", type: "select", options: ["Male", "Female"] },
      { key: "civil_status", label: "Civil Status", type: "select", options: ["Single", "Married", "Widowed", "Separated"] },
      { key: "citizenship", label: "Citizenship" },
      { key: "religion", label: "Religion" },
      { key: "blood_type", label: "Blood Type", type: "select", options: ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] },
      { key: "height", label: "Height (cm)", type: "number", step: "1" },
    ],
  },
  {
    title: "Contact and address",
    fields: [
      { key: "contact_number", label: "Mobile Number", type: "tel", required: true },
      { key: "email", label: "PDS Email Address", type: "email", required: true },
      { key: "permanent_address", label: "Permanent Address", type: "textarea", required: true, fullWidth: true },
    ],
  },
  {
    title: "Family",
    fields: [
      { key: "father_name", label: "Father's Name" },
      { key: "mother_name", label: "Mother's Maiden Name" },
      { key: "number_of_dependents", label: "Number of Dependents", type: "number", step: "1", required: true },
      { key: "spouse_name", label: "Spouse Name" },
      { key: "spouse_occupation", label: "Spouse Occupation" },
      { key: "spouse_date_of_birth", label: "Spouse Date of Birth", type: "date" },
    ],
  },
  {
    title: "Employment and other information",
    fields: [
      { key: "employer_name", label: "Employer Name" },
      { key: "position", label: "Position" },
      { key: "occupation", label: "Occupation", required: true },
      { key: "educational_attainment", label: "Educational Attainment" },
      { key: "income_source", label: "Source of Income" },
      { key: "annual_income", label: "Annual Income" },
      { key: "other_income", label: "Other Income" },
      { key: "tin_number", label: "TIN Number" },
      { key: "gsis_number", label: "GSIS Number" },
    ],
  },
];

const PROFILE_FIELDS = PROFILE_SECTIONS.flatMap((section) => section.fields);

const formatDate = (value) => {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? String(value)
    : d.toLocaleDateString("en-US", { year: "numeric", month: "2-digit", day: "2-digit" });
};

const peso = (value) =>
  value == null || value === ""
    ? ""
    : `₱${Number(value).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function ReadOnlyField({ label, value, hint, placeholder = "—" }) {
  return (
    <div>
      <label className="block text-sm font-medium text-gray-600 mb-2">{label}</label>
      <input
        type="text"
        value={value ?? ""}
        placeholder={placeholder}
        readOnly
        disabled
        className="w-full px-4 py-2 border border-gray-300 rounded-lg bg-gray-100 text-gray-700 cursor-not-allowed"
      />
      {hint ? <p className="text-xs text-gray-500 mt-1">{hint}</p> : null}
    </div>
  );
}

function ProfileField({ field, value, editing, onChange }) {
  const fieldValue = value ?? "";
  const inputClassName = "w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 text-sm text-gray-900 focus:border-green-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-green-700/20";

  if (!editing) {
    const displayValue = field.type === "date" ? formatDate(fieldValue) : fieldValue;
    return <ReadOnlyField label={field.label} value={displayValue} />;
  }

  const label = (
    <label htmlFor={`profile-${field.key}`} className="mb-2 block text-sm font-medium text-gray-700">
      {field.label}{field.required ? <span className="text-red-700"> *</span> : null}
    </label>
  );
  const controlProps = {
    id: `profile-${field.key}`,
    value: field.type === "date" && fieldValue ? String(fieldValue).slice(0, 10) : fieldValue,
    onChange: (event) => onChange(field.key, event.target.value),
    required: field.required,
    className: inputClassName,
  };

  return (
    <div className={field.fullWidth ? "sm:col-span-2 lg:col-span-4" : ""}>
      {label}
      {field.type === "select" ? (
        <select {...controlProps}>
          <option value="">Select an option</option>
          {field.options.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      ) : field.type === "textarea" ? (
        <textarea {...controlProps} rows={3} maxLength={1000} />
      ) : (
        <input
          {...controlProps}
          type={field.type || "text"}
          min={field.type === "number" ? "0" : undefined}
          step={field.step}
          maxLength={field.type === "number" ? undefined : 500}
        />
      )}
    </div>
  );
}

const Record_Details = ({ backPath = '/Secretary_Records' }) => {
  const { id } = useParams();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [record, setRecord] = useState(null);
  const [profileDraft, setProfileDraft] = useState({});
  const [editingProfile, setEditingProfile] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saveSuccess, setSaveSuccess] = useState("");

  const rtVersion = useRealtimeVersion(RT.MEMBERS);
  const rtSeen = useRef(rtVersion);
  useEffect(() => {
    const silent = rtSeen.current !== rtVersion;
    rtSeen.current = rtVersion;
    async function loadDetails() {
      if (!id) return;
      if (!silent) setLoading(true);
      if (!silent) setError("");
      try {
        const response = await fetch(`${API_BASE_URL}/api/secretary/membership-records/${encodeURIComponent(id)}`, {
          method: "GET",
          headers: { ...(await authHeaders()), Accept: "application/json" },
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload?.success) {
          throw new Error(payload?.detail || payload?.message || "Failed to load record details.");
        }
        const details = payload.data || {};
        setRecord(details);
        setProfileDraft(details.profile || {});
      } catch (err) {
        if (silent) return;
        setError(err?.message || "Unable to load record details.");
      } finally {
        if (!silent) setLoading(false);
      }
    }

    loadDetails();
  }, [id, rtVersion]);

  const r = record || {};
  const status = String(r.member_status || "active").toLowerCase();
  // Closed = terminated and CBU fully settled; exiting = CBU applied to loans,
  // leaves once the rest is paid. Both show the termination section.
  const terminated = status === "terminated" || status === "closed";
  const profile = r.profile || {};
  const profileChanged = PROFILE_FIELDS.some(
    ({ key }) => String(profileDraft[key] ?? "") !== String(profile[key] ?? "")
  );
  const STATUS = {
    active: { label: "Active", className: "bg-green-50 text-green-700" },
    exiting: { label: "Exiting — balance due", className: "bg-amber-50 text-amber-800" },
    terminated: { label: "Terminated", className: "bg-red-50 text-red-700" },
    closed: { label: "Closed", className: "bg-gray-100 text-gray-700" },
  }[status] || { label: "Active", className: "bg-green-50 text-green-700" };

  const handleProfileChange = (key, value) => {
    setProfileDraft((previous) => ({ ...previous, [key]: value }));
    setSaveError("");
    setSaveSuccess("");
  };

  const cancelProfileEdit = () => {
    setProfileDraft(profile);
    setEditingProfile(false);
    setSaveError("");
    setSaveSuccess("");
  };

  const saveProfile = async () => {
    const changes = Object.fromEntries(
      PROFILE_FIELDS
        .filter(({ key }) => String(profileDraft[key] ?? "") !== String(profile[key] ?? ""))
        .map(({ key }) => [key, profileDraft[key] ?? ""])
    );
    if (!Object.keys(changes).length) {
      setSaveError("No profile changes to save.");
      return;
    }

    setSavingProfile(true);
    setSaveError("");
    setSaveSuccess("");
    try {
      const response = await fetch(
        `${API_BASE_URL}/api/secretary/membership-records/${encodeURIComponent(id)}/profile`,
        {
          method: "PATCH",
          headers: {
            ...(await authHeaders()),
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ changes }),
        }
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.detail || payload?.message || "Unable to save profile changes.");
      }

      const updated = payload.data || {};
      setRecord((previous) => ({ ...previous, ...updated }));
      setProfileDraft(updated.profile || {});
      setEditingProfile(false);
      setSaveSuccess("Member profile updated.");
      invalidateCache("secretary_membership_records");
    } catch (err) {
      setSaveError(err?.message || "Unable to save profile changes.");
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col p-4 sm:p-8">
      <div className="w-full min-w-0">
        <button
          onClick={() => navigate(backPath)}
          className="flex items-center gap-2 text-green-700 font-semibold hover:text-green-800 mb-6 transition-colors"
        >
          <ChevronLeft size={20} />
          Back to Membership Records
        </button>

        <div className="w-full rounded-xl border border-gray-200 bg-white p-5 shadow-sm sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-8">
            <h1 className="text-3xl font-bold text-gray-800">{r.name || "Membership Record"}</h1>
            {record ? (
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${STATUS.className}`}>
                {STATUS.label}
              </span>
            ) : null}
          </div>

          {loading ? (
            <div className="mb-6 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-700">Loading record details...</div>
          ) : null}

          {error ? (
            <div className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
          ) : null}

          {saveError ? (
            <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{saveError}</div>
          ) : null}
          {saveSuccess ? (
            <div role="status" className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">{saveSuccess}</div>
          ) : null}

          <section className="mb-8 border-b border-gray-200 pb-8">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-gray-800">Personal and Contact Information</h2>
                <p className="mt-1 text-sm text-gray-500">Update the member&apos;s personal profile details.</p>
              </div>
              {!terminated && !editingProfile ? (
                <button
                  type="button"
                  onClick={() => { setEditingProfile(true); setSaveError(""); setSaveSuccess(""); }}
                  className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-green-700/30"
                >
                  <Pencil size={16} />
                  Edit profile
                </button>
              ) : null}
            </div>

            {PROFILE_SECTIONS.map((section) => (
              <div key={section.title} className="mb-6 last:mb-0">
                <h3 className="mb-3 text-sm font-semibold text-gray-700">{section.title}</h3>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {section.fields.map((field) => (
                    <ProfileField
                      key={field.key}
                      field={field}
                      value={profileDraft[field.key]}
                      editing={editingProfile}
                      onChange={handleProfileChange}
                    />
                  ))}
                </div>
              </div>
            ))}

            <p className="mt-4 text-xs text-gray-500">
              Net take-home pay requires a payslip and Bookkeeper approval. Membership capital and termination records are managed separately.
            </p>
            {editingProfile ? (
              <div className="mt-6 flex flex-wrap justify-end gap-3">
                <button
                  type="button"
                  onClick={cancelProfileEdit}
                  disabled={savingProfile}
                  className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                >
                  <X size={16} />
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={saveProfile}
                  disabled={savingProfile || !profileChanged}
                  className="inline-flex items-center gap-2 rounded-lg bg-green-800 px-4 py-2 text-sm font-semibold text-white hover:bg-green-900 focus:outline-none focus:ring-2 focus:ring-green-700/40 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Save size={16} />
                  {savingProfile ? "Saving..." : "Save changes"}
                </button>
              </div>
            ) : null}
          </section>

          {/* Section 1: Membership Information */}
          <div className="mb-8">
            <h2 className="text-lg font-semibold text-gray-700 mb-4">Section 1: Membership Information</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              <ReadOnlyField label="Membership Number" value={r.membership_number} />
              <ReadOnlyField label="Date of Membership" value={formatDate(r.date_of_membership)} />
              <ReadOnlyField label="BOD Resolution Number" value={r.bod_resolution_number} />
            </div>
          </div>

          {/* Section 2: Initial Capital Subscription */}
          <div className="mb-8">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-gray-700">Section 2: Initial Capital Subscription</h2>
              <span className="text-xs font-semibold text-gray-400 uppercase">Share Capital</span>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <ReadOnlyField label="Number of Shares" value={r.number_of_shares} hint="Auto-computed from CBU balance" />
              <ReadOnlyField label="Amount (₱)" value={r.amount} hint="Auto-computed from CBU balance" />
              <ReadOnlyField label="Initial Paid-up Capital (₱)" value={r.initial_paid_up_capital} hint="Set once from first CBU payment" />
            </div>
          </div>

          {/* Section 3: Termination of Membership */}
          <div className="mb-8">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-gray-700">Section 3: Termination of Membership</h2>
              <span className="text-xs font-semibold text-gray-400 uppercase">{STATUS.label}</span>
            </div>
            {terminated ? (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <ReadOnlyField label="Termination BOD Resolution Number" value={r.termination_resolution_number} />
                  <ReadOnlyField label="Effective Date" value={formatDate(r.termination_date)} />
                  <ReadOnlyField label="Reason" value={r.termination_reason} />
                  <ReadOnlyField label="CBU at Termination" value={peso(r.termination_cbu_total)} />
                  <ReadOnlyField label="CBU Applied to Loans" value={peso(r.cbu_applied_to_loans ?? 0)} />
                  <ReadOnlyField label="CBU Paid Out" value={peso(r.cbu_paid_out ?? 0)} hint="Handed to the member by the Cashier" />
                  <ReadOnlyField label="CBU Still Owed to Member" value={peso(r.cbu_remaining ?? 0)} hint={status === "closed" ? "Fully settled — membership closed" : undefined} />
                </div>
                {r.termination_notes ? (
                  <div className="mt-6">
                    <ReadOnlyField label="Notes" value={r.termination_notes} />
                  </div>
                ) : null}
              </>
            ) : status === "exiting" ? (
              <>
                <p className="mb-4 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
                  This member&apos;s CBU was applied to their loans. They leave the cooperative automatically once the remaining loan balance is paid.
                </p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  <ReadOnlyField label="Reason" value={r.termination_reason} />
                  <ReadOnlyField label="CBU Applied to Loans" value={peso(r.cbu_applied_to_loans ?? 0)} />
                </div>
              </>
            ) : (
              <p className="text-sm text-gray-500 bg-gray-50 border border-gray-200 rounded-lg px-4 py-3">
                No termination on record. Terminations are recorded by the BOD in Account Management.
              </p>
            )}
          </div>

          <div className="flex justify-end mt-10 pt-6 border-t border-gray-200">
            <button
              onClick={() => navigate(backPath)}
              className="px-6 py-2 border border-gray-300 rounded-lg text-gray-700 font-medium hover:bg-gray-50 transition-colors"
            >
              Back
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Record_Details;
