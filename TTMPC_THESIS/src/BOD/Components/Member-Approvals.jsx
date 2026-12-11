import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, NavLink } from "react-router-dom";
import { useRealtimeRefetch } from "../../hooks/useRealtimeRefetch";
import { RT } from "../../lib/realtimeSync";
import { StatCard, StatCardRow } from "../../components/StatCard";
import StaffSidebar from "../../components/StaffSidebar";
import { bodNav } from "../../components/StaffSidebar/configs/bod";
import { useNotification } from "../../contex/NotificationContext";
import StaffTopbar from "../../components/StaffTopbar";
import Pagination from "../../components/Pagination";
import TableActionButton from "../../components/TableActionButton";
import TableStateRow from "../../components/TableStateRow";
import { 
  LayoutDashboard, 
  Users, 
  CreditCard,
  Search,
  Bell,
  UserPlus,
  ClipboardList,
  BadgeCheck,
  Banknote,
  ChevronDown,
  Download,
  CalendarDays,
  CalendarCheck,
  Archive,
  FileText,
  ShieldCheck,
  AlertTriangle,
  History,
  ArrowRight,
  CheckCircle2,
  Clock3,
  MapPin,
  Pencil,
  Save,
  X
} from 'lucide-react';
import { supabase } from "../../supabaseClient";
import { authHeaders } from "../../utils/authHeaders";
import { resolveAccountFromSessionUser } from "../../utils/sessionIdentity";
import logo from "../../assets/img/ttmpc logo.png";
import NotificationBell from "../../components/NotificationBell";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";

const localDateInputValue = () => {
  const today = new Date();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  return `${today.getFullYear()}-${month}-${day}`;
};

const formatPmesDate = (value) => {
  const [year, month, day] = String(value || "").split("-").map(Number);
  if (!year || !month || !day) return "Not set";
  return new Date(year, month - 1, day).toLocaleDateString("en-PH", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
};

const formatPmesTime = (value) => {
  const [hoursValue, minutesValue] = String(value || "").split(":");
  const hours = Number(hoursValue);
  const minutes = Number(minutesValue);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return "Not set";
  const displayHour = hours % 12 || 12;
  return `${displayHour}:${String(minutes).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`;
};

const normalizePmesScheduleValues = (schedule) => ({
  schedule_date: String(schedule?.schedule_date || "").slice(0, 10),
  start_time: String(schedule?.start_time || "").slice(0, 5),
  venue: String(schedule?.venue || "").trim(),
  details: String(schedule?.details || "").trim(),
});

const pmesScheduleValuesMatch = (left, right) => {
  const leftValues = normalizePmesScheduleValues(left);
  const rightValues = normalizePmesScheduleValues(right);
  return Object.keys(leftValues).every((key) => leftValues[key] === rightValues[key]);
};

const Member_Approvals = () => {
  const navigate = useNavigate();
  const { addNotification } = useNotification();
  const [activeTab, setActiveTab] = useState("Pending");
  const [applications, setApplications] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selectedEvaluationRow, setSelectedEvaluationRow] = useState(null);
  const [isPmesScheduleOpen, setIsPmesScheduleOpen] = useState(false);
  const [isPmesScheduleLoading, setIsPmesScheduleLoading] = useState(false);
  const [isPmesScheduleSaving, setIsPmesScheduleSaving] = useState(false);
  const [isPmesScheduleEditing, setIsPmesScheduleEditing] = useState(false);
  const [pmesSchedule, setPmesSchedule] = useState(null);
  const [pmesScheduleError, setPmesScheduleError] = useState("");
  const [pmesScheduleEditError, setPmesScheduleEditError] = useState("");
  const [pmesNotificationReport, setPmesNotificationReport] = useState(null);
  const [sharedPmesSchedule, setSharedPmesSchedule] = useState(null);
  const [sharedPmesScheduleLoading, setSharedPmesScheduleLoading] = useState(true);
  const [sharedPmesScheduleError, setSharedPmesScheduleError] = useState("");
  const [pmesScheduleForm, setPmesScheduleForm] = useState({
    schedule_date: "",
    start_time: "",
    venue: "",
    details: "",
  });
  const [portalRole, setPortalRole] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [authReady, setAuthReady] = useState(false);
  const fetchRequestIdRef = useRef(0);
  const [tabCounts, setTabCounts] = useState({
    Pending: 0,
    Training: 0,
    Reschedule: 0,
    Approved: 0,
    "For Revision": 0,
    "Official Member": 0,
  });
  const [rescheduledAppIds, setRescheduledAppIds] = useState([]);
  const [rescheduledScheduleById, setRescheduledScheduleById] = useState({});
  const [stats, setStats] = useState({
    newThisMonth: null,
    avgPendingDays: null,
    approvalRate: null,
    approvedThisMonth: null,
  });
  const LIMIT = 10;

  const requestPmesSchedule = async (method = "GET", body) => {
    const bearerHeaders = await authHeaders();
    const headers = {
      ...bearerHeaders,
      Accept: "application/json",
    };
    if (body) headers["Content-Type"] = "application/json";

    let response;
    try {
      response = await fetch(`${API_BASE_URL}/api/bod/pmes-schedule`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (error) {
      throw new Error(error.message || "Unable to connect to the PMES schedule service.");
    }

    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("The PMES schedule service returned an unreadable response.");
    }

    if (!response.ok) {
      const detail = Array.isArray(result?.detail)
        ? result.detail.map((item) => item.msg).filter(Boolean).join(" ")
        : result?.detail;
      throw new Error(detail || "Unable to access the PMES schedule.");
    }

    return result;
  };

  const setPmesScheduleValues = (schedule) => {
    setPmesSchedule(schedule);
    setPmesScheduleForm({
      schedule_date: String(schedule?.schedule_date || "").slice(0, 10),
      start_time: String(schedule?.start_time || "").slice(0, 5),
      venue: schedule?.venue || "",
      details: schedule?.details || "",
    });
  };

  const updatePmesScheduleFormField = (field, value) => {
    setPmesScheduleEditError("");
    setPmesScheduleForm((current) => ({ ...current, [field]: value }));
  };

  const openPmesSchedule = async () => {
    setIsPmesScheduleOpen(true);
    setIsPmesScheduleLoading(true);
    setIsPmesScheduleEditing(false);
    setPmesScheduleError("");
    setPmesScheduleEditError("");
    setPmesNotificationReport(null);
    setPmesScheduleValues(null);

    try {
      const result = await requestPmesSchedule();
      const schedule = result?.schedule ?? null;
      setPmesScheduleValues(schedule);
      setSharedPmesSchedule(schedule);
      setSharedPmesScheduleError("");
      setIsPmesScheduleEditing(!schedule);
    } catch (error) {
      setPmesScheduleError(error.message || "Unable to load the PMES schedule.");
      setSharedPmesScheduleError(error.message || "Unable to load the PMES schedule.");
    } finally {
      setIsPmesScheduleLoading(false);
    }
  };

  const closePmesSchedule = () => {
    if (isPmesScheduleSaving) return;
    setIsPmesScheduleOpen(false);
    setPmesScheduleError("");
    setPmesScheduleEditError("");
  };

  const cancelPmesScheduleEdit = () => {
    if (!pmesSchedule) {
      closePmesSchedule();
      return;
    }
    setPmesScheduleValues(pmesSchedule);
    setIsPmesScheduleEditing(false);
    setPmesScheduleError("");
    setPmesScheduleEditError("");
  };

  const savePmesSchedule = async (event) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const submittedSchedule = {
      schedule_date: String(formData.get("schedule_date") || ""),
      start_time: String(formData.get("start_time") || ""),
      venue: String(formData.get("venue") || ""),
      details: String(formData.get("details") || ""),
    };
    setPmesScheduleEditError("");
    if (pmesSchedule && pmesScheduleValuesMatch(submittedSchedule, pmesSchedule)) {
      setPmesScheduleEditError("No changes to save. Update a field, then try again.");
      return;
    }

    setIsPmesScheduleSaving(true);
    setPmesScheduleError("");
    setPmesNotificationReport(null);

    try {
      const result = await requestPmesSchedule("PUT", submittedSchedule);
      const schedule = result?.schedule;
      if (!schedule) {
        throw new Error("The saved schedule was not returned. Please reload and try again.");
      }
      if (!pmesScheduleValuesMatch(submittedSchedule, schedule)) {
        throw new Error("The schedule was not saved as entered. Please try again and confirm the saved details.");
      }
      setPmesScheduleValues(schedule);
      setSharedPmesSchedule(schedule);
      setSharedPmesScheduleError("");
      setPmesScheduleEditError("");
      setIsPmesScheduleEditing(false);
      const report = result?.notifications ?? null;
      setPmesNotificationReport(report);
      const failedCount = Number(report?.failed || 0);
      const sentCount = Number(report?.sent || 0);
      if (failedCount > 0) {
        addNotification(
          `Schedule saved, but ${failedCount} PMES notice(s) failed to send.`,
          "error"
        );
      } else if (report?.status === "unchanged") {
        addNotification("PMES schedule is unchanged; no notices were sent.", "success");
      } else if (Number(report?.eligible || 0) === 0) {
        addNotification("PMES schedule saved; no incomplete Training applicants needed a notice.", "success");
      } else {
        addNotification(`PMES schedule saved and sent to ${sentCount} applicant(s).`, "success");
      }
    } catch (error) {
      setPmesScheduleError(error.message || "Unable to save the PMES schedule.");
    } finally {
      setIsPmesScheduleSaving(false);
    }
  };

  // LOGIC FIX: Added 'Training' to match your SQL Insert exactly
  const getStatusOrClause = (statusTab, roleOverride) => {
    const tab = roleOverride === "secretary" ? "Pending" : statusTab;

    const buildStatusClause = (values) => {
      const uniqueValues = [...new Set(values)];
      return uniqueValues.map((value) => `application_status.eq.${value}`).join(",");
    };

    if (tab === "Pending") {
      return buildStatusClause(["pending", "Pending", "PENDING"]);
    }
    if (tab === "Training" || tab === "Reschedule") {
      // Both tabs share the same application_status values. The split is done
      // client-side by cross-referencing attendance_logs for members who have
      // a "Rescheduled Training" log.
      return buildStatusClause([
        "Training", // Matches your INSERT
        "training",
        "1st Training",
        "1st_training",
        "training 1",
      ]);
    }
    if (tab === "For Revision") {
      return buildStatusClause(["for revision", "For Revision", "revision", "Revision"]);
    }
    if (tab === "Official Member" || tab === "Approved") {
      return buildStatusClause(["official member", "Official Member", "member", "Member"]);
    }
    return "";
  };

  const resolvePortalRole = async (sessionUser) => {
    if (!sessionUser?.id && !sessionUser?.email) return "";
    const account = await resolveAccountFromSessionUser(sessionUser);
    if (account?.role) {
      return String(account.role).trim().toLowerCase();
    }
    return "";
  };

  const fetchRescheduledAppIds = async () => {
    // A member belongs to the Reschedule tab as soon as they are marked Absent
    // at the Training stage (whether or not a new date has been picked yet).
    // We union that with any explicit "Rescheduled Training" logs so both
    // states move the row out of Training and into Reschedule consistently.
    const [rescheduledRes, absentRes] = await Promise.all([
      supabase
        .from("attendance_logs")
        .select("application_id, meeting_date, recorded_at")
        .eq("training_stage", "Rescheduled Training")
        .order("recorded_at", { ascending: false }),
      supabase
        .from("attendance_logs")
        .select("application_id")
        .eq("training_stage", "Training")
        .in("attendance_status", ["Absent", "Rescheduled"]),
    ]);
    if (rescheduledRes.error) {
      console.warn("Unable to load rescheduled logs:", rescheduledRes.error.message || rescheduledRes.error);
    }
    if (absentRes.error) {
      console.warn("Unable to load absent training logs:", absentRes.error.message || absentRes.error);
    }
    const ids = [
      ...(rescheduledRes.data || []),
      ...(absentRes.data || []),
    ].map((r) => r.application_id).filter(Boolean);
    const scheduleById = {};
    for (const log of rescheduledRes.data || []) {
      if (log.application_id && !scheduleById[log.application_id]) {
        scheduleById[log.application_id] = log;
      }
    }
    return {
      ids: [...new Set(ids)],
      scheduleById,
    };
  };

  const fetchData = async (pageNumber = 1, roleOverride = portalRole, { silent = false } = {}) => {
    const requestId = ++fetchRequestIdRef.current;
    if (!silent) setLoading(true);
    const from = (pageNumber - 1) * LIMIT;
    const to = from + LIMIT - 1;

    const effectiveTab = roleOverride === "secretary" ? "Pending" : activeTab;
    const isTrainingSplitTab = effectiveTab === "Training" || effectiveTab === "Reschedule";

    // For Training / Reschedule we need the rescheduled ID set to split rows
    // between the two tabs. Pull it fresh so newly-rescheduled members move
    // out of Training immediately.
    let currentRescheduledIds = rescheduledAppIds;
    if (isTrainingSplitTab) {
      const rescheduleData = await fetchRescheduledAppIds();
      currentRescheduledIds = rescheduleData.ids;
      if (requestId !== fetchRequestIdRef.current) return;
      setRescheduledAppIds(currentRescheduledIds);
      setRescheduledScheduleById(rescheduleData.scheduleById);
    }

    let query = supabase
      .from("member_applications")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false });

    const statusClause = getStatusOrClause(activeTab, roleOverride);
    if (statusClause) {
      query = query.or(statusClause);
    }

    if (isTrainingSplitTab && currentRescheduledIds.length > 0) {
      if (effectiveTab === "Reschedule") {
        query = query.in("application_id", currentRescheduledIds);
      } else {
        // Training: exclude anyone who has been rescheduled.
        const notInList = `(${currentRescheduledIds.map((id) => `"${id}"`).join(",")})`;
        query = query.not("application_id", "in", notInList);
      }
    } else if (isTrainingSplitTab && effectiveTab === "Reschedule") {
      // No rescheduled logs at all → empty page.
      if (requestId !== fetchRequestIdRef.current) return;
      setApplications([]);
      setTotalCount(0);
      setTotalPages(1);
      setLoading(false);
      return;
    }

    query = query.range(from, to);

    const { data, count, error } = await query;

    if (requestId !== fetchRequestIdRef.current) return;
    if (error) {
      console.error("Supabase Error:", error);
      setLoading(false);
      return;
    }

    setApplications(data || []);
    const resolvedCount = count || 0;
    setTotalCount(resolvedCount);
    setTotalPages(Math.max(1, Math.ceil(resolvedCount / LIMIT)));
    setLoading(false);
  };

  const fetchTabCounts = async (roleOverride = portalRole) => {
    const requestId = fetchRequestIdRef.current;
    const tabsForCounts = ["Pending", "Training", "Approved", "For Revision", "Official Member"];

    const rescheduleData = await fetchRescheduledAppIds();
    const rescheduledIds = rescheduleData.ids;
    if (requestId !== fetchRequestIdRef.current) return;
    setRescheduledAppIds(rescheduledIds);
    setRescheduledScheduleById(rescheduleData.scheduleById);

    const countResults = await Promise.all(
      tabsForCounts.map(async (tab) => {
        let countQuery = supabase
          .from("member_applications")
          .select("application_id", { count: "exact", head: true });

        const statusClause = getStatusOrClause(tab, roleOverride);
        if (statusClause) {
          countQuery = countQuery.or(statusClause);
        }

        // Training count must exclude rescheduled members so it matches the
        // filtered fetch above.
        if (tab === "Training" && rescheduledIds.length > 0) {
          const notInList = `(${rescheduledIds.map((id) => `"${id}"`).join(",")})`;
          countQuery = countQuery.not("application_id", "in", notInList);
        }

        const { count, error } = await countQuery;
        if (requestId !== fetchRequestIdRef.current) return { tab, count: 0 };
        return { tab, count: count || 0, error };
      })
    );

    const nextCounts = countResults.reduce((acc, result) => {
      acc[result.tab] = result.count;
      return acc;
    }, {});

    // Reschedule count = training-status applications that also have a
    // rescheduled log. Compute via a targeted count query.
    if (rescheduledIds.length > 0) {
      const trainingClause = getStatusOrClause("Training", roleOverride);
      let rescheduleCountQuery = supabase
        .from("member_applications")
        .select("application_id", { count: "exact", head: true })
        .in("application_id", rescheduledIds);
      if (trainingClause) rescheduleCountQuery = rescheduleCountQuery.or(trainingClause);
      const { count: rescheduleCount } = await rescheduleCountQuery;
      if (requestId === fetchRequestIdRef.current) {
        nextCounts.Reschedule = rescheduleCount || 0;
      }
    } else {
      nextCounts.Reschedule = 0;
    }

    setTabCounts((prev) => ({ ...prev, ...nextCounts }));
  };

  const fetchStats = async () => {
    // Pull only the columns needed to compute stats. All rows are needed so
    // approval rate is calculated across the whole applicant history.
    const { data, error } = await supabase
      .from("member_applications")
      .select("created_at,application_status,approved_at");
    if (error) {
      console.error("Stats fetch error:", error);
      return;
    }

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const isPending = (s) => /^pending$/i.test(String(s || "").trim());
    const isApproved = (s) => {
      const v = String(s || "").trim().toLowerCase();
      return v === "official member" || v === "member";
    };
    const isRejected = (s) => {
      const v = String(s || "").trim().toLowerCase();
      return v === "rejected" || v === "denied" || v === "for revision" || v === "revision";
    };

    let newThisMonth = 0;
    let pendingDaysSum = 0;
    let pendingCount = 0;
    let approved = 0;
    let decided = 0;
    // Approved-this-month is keyed off approved_at (when BOD actually
    // decided), not created_at (when the applicant submitted) — an
    // application submitted last month but approved today must still count.
    let approvedThisMonth = 0;

    (data || []).forEach((row) => {
      const created = row.created_at ? new Date(row.created_at) : null;
      if (created && created >= monthStart) newThisMonth += 1;
      if (isPending(row.application_status) && created) {
        const days = (now - created) / (1000 * 60 * 60 * 24);
        if (Number.isFinite(days) && days >= 0) {
          pendingDaysSum += days;
          pendingCount += 1;
        }
      }
      if (isApproved(row.application_status)) {
        approved += 1;
        decided += 1;
        if (row.approved_at) {
          const approvedAt = new Date(row.approved_at);
          if (approvedAt >= monthStart && approvedAt < monthEnd) approvedThisMonth += 1;
        }
      } else if (isRejected(row.application_status)) {
        decided += 1;
      }
    });

    setStats({
      newThisMonth,
      avgPendingDays: pendingCount ? pendingDaysSum / pendingCount : 0,
      approvalRate: decided ? (approved / decided) * 100 : null,
      approvedThisMonth,
    });
  };

  useEffect(() => {
    const checkSessionAndFetch = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (session) {
        const role = await resolvePortalRole(session.user);
        setPortalRole(role);
        fetchData(1, role);
        fetchTabCounts(role);
        fetchStats();
      }
      setAuthReady(true);
    };
    checkSessionAndFetch();
  }, []);

  useEffect(() => {
    if (!authReady) return;
    fetchData(page, portalRole);
  }, [authReady, portalRole, page, activeTab]);

  useEffect(() => {
    if (!authReady) return;
    fetchTabCounts(portalRole);
    fetchStats();
  }, [authReady, portalRole]);

  useEffect(() => {
    if (!authReady || portalRole !== "bod" || !["Training", "Reschedule"].includes(activeTab)) {
      setSharedPmesScheduleLoading(false);
      return;
    }

    let active = true;
    setSharedPmesScheduleLoading(true);
    setSharedPmesScheduleError("");

    const loadSharedSchedule = async () => {
      try {
        const headers = await authHeaders();
        const response = await fetch(`${API_BASE_URL}/api/bod/pmes-schedule`, {
          headers: { ...headers, Accept: "application/json" },
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(result?.detail || "Unable to load the shared PMES schedule.");
        }
        if (active) setSharedPmesSchedule(result?.schedule ?? null);
      } catch (error) {
        if (active) {
          setSharedPmesSchedule(null);
          setSharedPmesScheduleError(error.message || "Unable to load the shared PMES schedule.");
        }
      } finally {
        if (active) setSharedPmesScheduleLoading(false);
      }
    };

    loadSharedSchedule();
    return () => {
      active = false;
    };
  }, [authReady, portalRole, activeTab]);

  useEffect(() => {
    setPage(1);
  }, [activeTab]);

  // Realtime: applications submitted, paid, trained or approved by anyone —
  // refresh the current tab/page, the tab counts and the KPI strip.
  useRealtimeRefetch([...RT.MEMBERS, ...RT.ATTENDANCE], () => {
    if (!authReady) return;
    fetchData(page, portalRole, { silent: true });
    fetchTabCounts(portalRole);
    fetchStats();
  });


  const normalizeStatus = (applicationStatus, trainingStatus) => {
    const normalized = (applicationStatus || "").toLowerCase().trim();
    if (normalized === "pending") return "Pending";
    if (normalized === "training" || normalized === "1st training") return "Training";
    if (normalized === "for revision" || normalized === "revision") return "For Revision";
    if (normalized === "official member" || normalized === "member") return "Official Member";
    return "Pending";
  };

  const formattedRows = useMemo(() => {
    const rows = applications.map((app) => {
      const fullName = [app.first_name, app.middle_name, app.surname]
        .map((item) => (item || "").trim())
        .filter(Boolean)
        .join(" ");

      const normalizedStatusValue = normalizeStatus(app.application_status);
      const cleanAttendance = (app.attendance_status || "Pending").replace(/^[•\s]+/, "").trim();
      const savedReschedule = rescheduledScheduleById[app.application_id];
      let trainingDate = "Not scheduled";
      if (normalizedStatusValue === "Training" && activeTab === "Reschedule") {
        trainingDate = savedReschedule?.meeting_date
          ? formatPmesDate(savedReschedule.meeting_date)
          : "Not yet rescheduled";
      } else if (normalizedStatusValue === "Training" && cleanAttendance.toLowerCase() === "present") {
        trainingDate = "Attendance recorded";
      } else if (normalizedStatusValue === "Training" && sharedPmesScheduleLoading) {
        trainingDate = "Loading shared schedule…";
      } else if (normalizedStatusValue === "Training" && sharedPmesScheduleError) {
        trainingDate = "Schedule unavailable";
      } else if (normalizedStatusValue === "Training" && sharedPmesSchedule) {
        trainingDate = [
          formatPmesDate(sharedPmesSchedule.schedule_date),
          formatPmesTime(sharedPmesSchedule.start_time),
          sharedPmesSchedule.venue,
        ].filter(Boolean).join(" · ");
      } else if (normalizedStatusValue === "Training") {
        trainingDate = "No shared PMES schedule set";
      }

      return {
        id: app.application_id,
        name: fullName || "Unnamed Applicant",
        email: app.email || "-",
        annualIncome: app.annual_income ? `₱${Number(app.annual_income).toLocaleString()}` : "N/A",
        date: app.created_at ? new Date(app.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "-",
        reason: app.remarks || "No reason provided",
        trainingDate,
        attendance: cleanAttendance,
        result: app.evaluation_result || "Pending",
        secretaryRemarks: app.remarks || "No secretary remarks yet.",
        status: normalizedStatusValue,
      };
    });
    
    // Sort so Pending status appears at the top
    return rows.sort((a, b) => {
      if (a.status === "Pending" && b.status !== "Pending") return -1;
      if (a.status !== "Pending" && b.status === "Pending") return 1;
      return 0;
    });
  }, [
    applications,
    activeTab,
    rescheduledScheduleById,
    sharedPmesSchedule,
    sharedPmesScheduleError,
    sharedPmesScheduleLoading,
  ]);

  const rowsForActiveTab = formattedRows;
  const isTrainingTab = activeTab === "Training" || activeTab === "Reschedule";
  const isSecretary = portalRole === "secretary";
  const canUseBodActions = !isSecretary;
  const visibleTabs = isSecretary
    ? ["Pending"]
    : ["Pending", "Training", "Reschedule", "Approved", "For Revision"];

  return (
    <div className="flex min-h-screen bg-[#F8FAFC]">
      <StaffSidebar portal="BOD" items={bodNav} />

       <div className="flex-1 min-w-0 flex flex-col h-screen overflow-hidden">
        <StaffTopbar portal="BOD" notifications={<NotificationBell />} />
        <main className="animate-page-in flex-1 overflow-y-auto p-8">
          <h1 className="text-2xl font-bold text-gray-900 mb-6">Member Approvals</h1>
          <StatCardRow cols={4}>
            <StatCard label="New This Month" value={stats.newThisMonth ?? "—"} icon={UserPlus} iconColor="text-[#2C7A3F]" />
            <StatCard
              label="Approved Applications"
              value={stats.approvedThisMonth ?? "—"}
              icon={CheckCircle2}
              iconColor="text-[#2C7A3F]"
              subtext="Approved this month"
            />
            <StatCard
              label="Avg Days in Pending"
              value={
                stats.avgPendingDays === null
                  ? "—"
                  : `${stats.avgPendingDays.toFixed(1)} ${stats.avgPendingDays === 1 ? "Day" : "Days"}`
              }
              icon={ClipboardList}
              iconColor="text-[#D97706]"
            />
            <StatCard
              label="Approval Rate"
              value={stats.approvalRate === null ? "—" : `${stats.approvalRate.toFixed(1)}%`}
              icon={BadgeCheck}
              iconColor="text-[#2C7A3F]"
            />
          </StatCardRow>

          <div className="bg-white border border-gray-100 rounded-xl shadow-sm overflow-hidden">
            {/* px-5 matches the p-5 left inset used by the title/table rows
                below, so tab labels, the section title, and every table
                column line up on the same left edge instead of the tabs
                sitting 4px further right (px-6) than everything else. */}
            <div className="flex items-center gap-6 px-5 pt-4 border-b border-gray-100">
              {visibleTabs.map(tab => (
                <button 
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={`flex items-center gap-2 pb-3 px-1 border-b-2 font-semibold text-sm transition-colors ${activeTab === tab ? "border-[#2C7A3F] text-[#2C7A3F]" : "border-transparent text-gray-500 hover:text-gray-700"}`}
                >
                  {tab}
                  <span className={`badge-animated text-[10px] px-2 py-0.5 rounded-full text-white ${activeTab === tab ? "bg-[#2C7A3F]" : "bg-gray-400"}`}>{tabCounts[tab]}</span>
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-3 p-5 text-sm sm:flex-row sm:items-center sm:justify-between">
               <h2 className="text-lg font-bold text-gray-800">{isTrainingTab ? `${activeTab} Attendance & Membership Approval` : `${activeTab} Applications`}</h2>
               <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-gray-500">
                    Showing {totalCount === 0 ? 0 : (page - 1) * LIMIT + 1}-{Math.min(page * LIMIT, totalCount)} of {totalCount} applications
                  </div>
                  {activeTab === "Pending" && portalRole === "bod" && (
                    <button
                      type="button"
                      onClick={openPmesSchedule}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#2E7A2A] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#245f21] focus:outline-none focus:ring-2 focus:ring-green-700 focus:ring-offset-2"
                      aria-haspopup="dialog"
                    >
                      <CalendarDays size={10} aria-hidden="true" />
                      PMES Schedule
                    </button>
                  )}
               </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-primary-deep text-[10px] uppercase tracking-wider text-white font-extrabold">
                    {isTrainingTab ? (
                      <>
                        <th className="p-5 font-bold">Member Name</th>
                        <th className="p-5 font-bold">Training Schedule</th>
                        <th className="p-5 font-bold">Attendance Status</th>
                        <th className="p-5 font-bold">Evaluation Result</th>
                        <th className="p-5 font-bold">Action</th>
                      </>
                    ) : (
                      <>
                        <th className="p-5 font-bold">Application ID</th>
                        <th className="p-5 font-bold">Member Name</th>
                        <th className="p-5 font-bold">Annual Income</th>
                        <th className="p-5 font-bold">Submitted Date</th>
                        {activeTab === "For Revision" && <th className="p-5 font-bold">Revision Notes</th>}
                        {(activeTab === "Pending" || activeTab === "Training" || activeTab === "Approved") && <th className="p-5 font-bold">Action</th>}
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <TableStateRow colSpan={5} variant="loading" label="Loading..." />
                  ) : rowsForActiveTab.length === 0 ? (
                    <TableStateRow
                      colSpan={5}
                      variant="empty"
                      icon={FileText}
                      label={`No ${activeTab.toLowerCase()} records found.`}
                    />
                  ) : (
                    rowsForActiveTab.map((row, index) => (
                      <tr key={index} className="border-b border-gray-100 hover:bg-gray-50/50 transition-colors">
                        {isTrainingTab ? (
                          <>
                            <td className="p-5 text-sm whitespace-nowrap">
                              <button onClick={() => canUseBodActions && navigate(`/member-approvals/${row.id}`)} className={`text-left font-semibold ${canUseBodActions ? 'text-gray-800 hover:text-blue-600 hover:underline' : 'text-gray-500'}`}>{row.name}</button>
                              <div className="text-xs text-gray-400">{row.email}</div>
                            </td>
                            <td className="p-5 text-sm text-gray-600">{row.trainingDate}</td>
                            <td className="p-5 text-sm">
                              <span className={`badge-animated inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-semibold border ${row.attendance === "Present" ? "border-green-300 bg-green-50 text-green-700" : "border-red-300 bg-red-50 text-red-600"}`}>
                                <span className={` ${row.attendance === "Present" ? "bg-green-500" : "bg-red-500"}`} />
                                {row.attendance}
                              </span>
                            </td>
                            <td className="p-5 text-sm">
                              <button onClick={() => canUseBodActions && setSelectedEvaluationRow(row)} className={`badge-animated px-3 py-1 rounded-full text-xs font-semibold border ${row.result === "Passed" ? "border-green-300 bg-green-50 text-green-700" : "border-yellow-300 bg-yellow-50 text-yellow-700"}`}>
                                {row.result === "Pending" ? "View Remarks" : row.result}
                              </button>
                            </td>
                            <td className="p-5 text-sm">
                              <TableActionButton
                                onClick={() => canUseBodActions && navigate(`/member-approvals/${row.id}`)}
                                disabled={!canUseBodActions}
                              >
                                View Details
                              </TableActionButton>
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="p-5 text-sm font-bold text-[#2C7A3F]">{row.id}</td>
                            <td className="p-5 text-sm">
                              <button onClick={() => canUseBodActions && navigate(`/member-approvals/${row.id}`)} className="font-bold text-gray-800 hover:text-blue-600 hover:underline">{row.name}</button>
                              <div className="text-xs text-gray-400">{row.email}</div>
                            </td>
                            <td className="p-5 text-sm text-gray-600 font-medium">{row.annualIncome}</td>
                            <td className="p-5 text-sm text-gray-500">{row.date}</td>
                            {activeTab === "For Revision" && <td className="p-5 text-sm"><span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-700">{row.reason}</span></td>}
                            {(activeTab === "Pending" || activeTab === "Training" || activeTab === "Approved") && (
                              <td className="p-5 text-sm">
                                <TableActionButton onClick={() => canUseBodActions && navigate(`/member-approvals/${row.id}`)} disabled={!canUseBodActions}>
                                  View Details
                                </TableActionButton>
                              </td>
                            )}
                          </>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <Pagination page={page} totalPages={totalPages} onChange={setPage} />
          </div>
        </main>
      </div>

      {isPmesScheduleOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-gray-900/60 p-4 backdrop-blur-sm">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="pmes-schedule-title"
            tabIndex={-1}
            className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            onKeyDown={(event) => {
              if (event.key === "Escape") closePmesSchedule();
            }}
          >
            <header className="flex items-start justify-between gap-4 border-b border-gray-200 bg-gray-50 px-6 py-5">
              <div>
                <h2 id="pmes-schedule-title" className="text-xl font-bold text-gray-900">
                  PMES Schedule
                </h2>
                <p className="mt-1 text-sm text-gray-600">
                  Set the cooperative's current Pre-Membership Education Seminar schedule.
                </p>
              </div>
              <button
                type="button"
                onClick={closePmesSchedule}
                disabled={isPmesScheduleSaving}
                autoFocus
                className="rounded-lg p-2 text-gray-500 transition-colors hover:bg-gray-200 hover:text-gray-800 focus:outline-none focus:ring-2 focus:ring-green-700 disabled:cursor-not-allowed disabled:opacity-50"
                aria-label="Close PMES schedule"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </header>

            <div className="overflow-y-auto px-6 py-5">
              {!isPmesScheduleLoading && pmesNotificationReport && (
                <div
                  className={`mb-5 rounded-lg border px-4 py-3 text-sm ${
                    pmesNotificationReport.failed > 0
                      ? "border-amber-300 bg-amber-50 text-amber-900"
                      : "border-green-200 bg-green-50 text-green-900"
                  }`}
                  role={pmesNotificationReport.failed > 0 ? "alert" : "status"}
                >
                  <p>
                    {pmesNotificationReport.failed > 0
                      ? `The schedule was saved. ${pmesNotificationReport.sent} notice(s) sent; ${pmesNotificationReport.failed} failed.`
                      : pmesNotificationReport.status === "unchanged"
                        ? "The schedule was unchanged, so no notices were sent."
                        : pmesNotificationReport.eligible === 0
                          ? "The schedule was saved. No incomplete Training applicants needed a notice."
                          : `The schedule was saved and ${pmesNotificationReport.sent} applicant(s) were notified.`}
                  </p>
                  {pmesNotificationReport.failures?.length > 0 && (
                    <ul className="mt-2 max-h-40 list-disc space-y-1 overflow-y-auto pl-5">
                      {pmesNotificationReport.failures.map((failure) => (
                        <li key={failure.application_id}>
                          {failure.member_name} ({failure.application_id}): {failure.reason}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {isPmesScheduleLoading ? (
                <div className="flex items-center gap-3 py-8 text-sm text-gray-600" role="status">
                  <span className="h-5 w-5 animate-spin rounded-full border-2 border-gray-300 border-t-green-700" />
                  Loading the current schedule…
                </div>
              ) : pmesScheduleError ? (
                <div className="space-y-4">
                  <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
                    {pmesScheduleError}
                  </p>
                  <button
                    type="button"
                    onClick={openPmesSchedule}
                    className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-green-700"
                  >
                    Try again
                  </button>
                </div>
              ) : isPmesScheduleEditing ? (
                <form id="pmes-schedule-form" onSubmit={savePmesSchedule} className="space-y-5">
                  {!pmesSchedule && (
                    <p className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
                      No PMES schedule has been set yet. Saving this form will set the shared schedule; it will not change any applicant's status.
                    </p>
                  )}
                  {pmesSchedule && (
                    <p className="text-sm text-gray-600">
                      Changing this schedule updates the shared PMES details. It does not change application or attendance status.
                    </p>
                  )}
                  {pmesScheduleEditError && (
                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="alert">
                      {pmesScheduleEditError}
                    </p>
                  )}
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="block text-sm font-semibold text-gray-800">
                      Training date
                      <span className="mt-1.5 block text-xs font-medium text-gray-600">Choose a date based on PMES availability.</span>
                      <input
                        type="date"
                        name="schedule_date"
                        required
                        min={localDateInputValue()}
                        value={pmesScheduleForm.schedule_date}
                        onChange={(event) => updatePmesScheduleFormField("schedule_date", event.target.value)}
                        className="mt-2 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2.5 text-sm font-normal text-gray-900 focus:border-green-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-green-700/30"
                      />
                    </label>
                    <label className="block text-sm font-semibold text-gray-800">
                      Start time
                      <span className="mt-1.5 block text-xs font-medium text-gray-600">Use the cooperative's local time.</span>
                      <input
                        type="time"
                        name="start_time"
                        required
                        value={pmesScheduleForm.start_time}
                        onChange={(event) => updatePmesScheduleFormField("start_time", event.target.value)}
                        className="mt-2 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2.5 text-sm font-normal text-gray-900 focus:border-green-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-green-700/30"
                      />
                    </label>
                  </div>
                  <label className="block text-sm font-semibold text-gray-800">
                    Venue
                    <input
                      type="text"
                      name="venue"
                      required
                      maxLength={250}
                      value={pmesScheduleForm.venue}
                      onChange={(event) => updatePmesScheduleFormField("venue", event.target.value)}
                      placeholder="Enter the PMES venue"
                      className="mt-2 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2.5 text-sm font-normal text-gray-900 placeholder:text-gray-500 focus:border-green-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-green-700/30"
                    />
                  </label>
                  <label className="block text-sm font-semibold text-gray-800">
                    Additional details <span className="font-normal text-gray-600">(optional)</span>
                    <textarea
                      name="details"
                      rows={3}
                      maxLength={2000}
                      value={pmesScheduleForm.details}
                      onChange={(event) => updatePmesScheduleFormField("details", event.target.value)}
                      placeholder="What applicants should know or bring"
                      className="mt-2 w-full resize-y rounded-lg border border-gray-300 bg-gray-50 px-3 py-2.5 text-sm font-normal text-gray-900 placeholder:text-gray-500 focus:border-green-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-green-700/30"
                    />
                    <span className="mt-1 block text-right text-xs font-normal text-gray-600">
                      {pmesScheduleForm.details.length}/2000
                    </span>
                  </label>
                </form>
              ) : pmesSchedule ? (
                <div className="space-y-5">
                  <dl className="grid gap-5 sm:grid-cols-2">
                    <div>
                      <dt className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-gray-600">
                        <CalendarDays size={15} aria-hidden="true" />
                        Training date
                      </dt>
                      <dd className="mt-1.5 text-base font-semibold text-gray-900">
                        {formatPmesDate(pmesSchedule.schedule_date)}
                      </dd>
                    </div>
                    <div>
                      <dt className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-gray-600">
                        <Clock3 size={15} aria-hidden="true" />
                        Start time
                      </dt>
                      <dd className="mt-1.5 text-base font-semibold text-gray-900">
                        {formatPmesTime(pmesSchedule.start_time)}
                      </dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-gray-600">
                        <MapPin size={15} aria-hidden="true" />
                        Venue
                      </dt>
                      <dd className="mt-1.5 text-base font-semibold text-gray-900">
                        {pmesSchedule.venue}
                      </dd>
                    </div>
                    {pmesSchedule.details && (
                      <div className="sm:col-span-2">
                        <dt className="text-xs font-bold uppercase tracking-wide text-gray-600">Additional details</dt>
                        <dd className="mt-1.5 whitespace-pre-wrap text-sm leading-6 text-gray-800">
                          {pmesSchedule.details}
                        </dd>
                      </div>
                    )}
                  </dl>
                </div>
              ) : null}
            </div>

            <footer className="flex flex-wrap justify-end gap-3 border-t border-gray-200 bg-gray-50 px-6 py-4">
              {isPmesScheduleEditing && !isPmesScheduleLoading && !pmesScheduleError ? (
                <>
                  <button
                    type="button"
                    onClick={cancelPmesScheduleEdit}
                    disabled={isPmesScheduleSaving}
                    className="rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-green-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    form="pmes-schedule-form"
                    disabled={isPmesScheduleSaving}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#2E7A2A] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#245f21] focus:outline-none focus:ring-2 focus:ring-green-700 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isPmesScheduleSaving ? (
                      <>
                        <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/50 border-t-white" />
                        Saving…
                      </>
                    ) : (
                      <>
                        <Save size={16} aria-hidden="true" />
                        Save schedule
                      </>
                    )}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={closePmesSchedule}
                    disabled={isPmesScheduleSaving}
                    className="rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-green-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Close
                  </button>
                  {!isPmesScheduleLoading && !pmesScheduleError && (
                    <button
                      type="button"
                      onClick={() => {
                        setPmesScheduleError("");
                        setPmesScheduleEditError("");
                        setPmesNotificationReport(null);
                        setIsPmesScheduleEditing(true);
                      }}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#2E7A2A] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#245f21] focus:outline-none focus:ring-2 focus:ring-green-700 focus:ring-offset-2"
                    >
                      <Pencil size={16} aria-hidden="true" />
                      {pmesSchedule ? "Edit schedule" : "Set schedule"}
                    </button>
                  )}
                </>
              )}
            </footer>
          </section>
        </div>
      )}

      {selectedEvaluationRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl p-6">
            <div className="flex items-start justify-between mb-4">
              <h3 className="text-xl font-bold text-gray-900">Evaluation Result Details</h3>
              <button onClick={() => setSelectedEvaluationRow(null)} className="text-gray-500 hover:text-gray-800 text-sm font-semibold">Close</button>
            </div>
            <div className="grid grid-cols-2 gap-4 mb-4 text-sm">
              <div><p className="text-gray-400 text-xs font-bold uppercase">Member</p><p className="font-semibold">{selectedEvaluationRow.name}</p></div>
              <div><p className="text-gray-400 text-xs font-bold uppercase">Attendance</p><p className="font-semibold">{selectedEvaluationRow.attendance}</p></div>
            </div>
            <div className="border rounded-lg p-4 bg-gray-50">
              <p className="text-gray-400 text-xs font-bold uppercase mb-2">Secretary Remarks</p>
              <p className="text-gray-800 text-sm whitespace-pre-wrap">{selectedEvaluationRow.secretaryRemarks}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Member_Approvals;