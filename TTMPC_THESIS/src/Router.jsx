import { createBrowserRouter, Navigate } from "react-router-dom";
import App from "./App";
import Bonus_Loan from "./LOANFORMS/Bonus_Loan";
import Consolidated_Loan from "./LOANFORMS/Consolidated_Loan";
import Emergency_Loan from "./LOANFORMS/Emergency_Loan";
import Sign_Up from "./Index_Pages/sign_up";
import MemberLogin from "./Index_Pages/memberlogin";
import ForgotPassword from "./Index_Pages/ForgotPassword";
import VerifyResetCode from "./Index_Pages/VerifyResetCode";
import ResetPassword from "./Index_Pages/ResetPassword";
import Login from "./Index_Pages/login";
import Dashboard from "./Bookkeeper/Components/bookkeeperDashboard";
import Records from "./Bookkeeper/Components/Member-Records";
import BookkeeperAccounting from "./Bookkeeper/Components/Accounting";
import AuditTrail from "./Bookkeeper/Components/Audit_Log";
import LoanApplication from "./Bookkeeper/Components/Loan-Application";
import MIGS from "./Bookkeeper/Components/MIGS";
import BookkeeperPayments from "./Bookkeeper/Components/Payments";
import BookkeeperRenewalOverrides from "./Bookkeeper/Components/Renewal_Overrides";
import BookkeeperProfileChanges from "./Bookkeeper/Components/Profile_Change_Requests";
import BookkeeperSavingsTransactions from "./Bookkeeper/Components/Savings-Transactions";
import BookkeeperSavingsAccounts from "./Bookkeeper/Components/Bookkeeper_Savings_Accounts";
import Bookkeeper_CBU from "./Bookkeeper/Components/Bookkeeper_CBU";
import Reports from "./Bookkeeper/Components/Reports";
import BookkeeperLoanApproval from "./Bookkeeper/Components/Loan-Approval";
import LoanLedger from "./Bookkeeper/Components/Loan-Ledger";
import Loan_Kiosk from "./Index_Pages/loan_kiosk";
import Verification from "./Index_Pages/verification";
import Member_Services from "./Index_Pages/member_services";
import Manage_Loans from "./Bookkeeper/Components/Manage-Loans";
import BookkeeperCreditRisk from "./Bookkeeper/Components/CreditRisk";
import ManagerCreditRisk from "./Manager/Components/CreditRisk";
import BODCreditRisk from "./BOD/Components/CreditRisk";
import Member_Details from "./Bookkeeper/Components/member_details";
import Bookkeeper_ISC from "./Bookkeeper/Components/ISC_Distribution";
import ISC_Journal from "./Bookkeeper/Components/ISC_Journal";
import Membership_Form from "./LOANFORMS/Membership_Form";
import Dashboard_BOD from "./BOD/Components/B-Dashboard";
import Member_Approvals from "./BOD/Components/Member-Approvals";
import MemberApprovalDetails from "./BOD/Components/MemberApprovalDetails";
import BOD_Loan_Approval from "./BOD/Components/BOD_Loan_Approval";
import BOD_Audit_Log from "./BOD/Components/Audit_Log";
import Manager_Audit_Log from "./Manager/Components/Audit_Log";
import Treasurer_Audit_Log from "./Treasurer/Components/Audit_Log";
import Cashier_Audit_Log from "./Cashier/Components/Audit_Log";
import StaffReceiptsPage from "./components/Receipt/StaffReceiptsPage";
import M_Dashboard from "./Manager/Components/M-Dashboard";
import Loan_Approval from "./Manager/Components/loan-approval";
import Manager_Reports from "./Manager/Components/Manager_Reports";
import Role_Selection from "./Index_Pages/role_selection";
import LoanApprovalDetails from "./Manager/Components/LoanApprovalDetails";
import Member_Dashboard from "./Member/Components/Member_Dashboard";
import Member_Loans from "./Member/Components/Member_Loans";
import Member_ApplyLoans from "./Member/Components/Member_ApplyLoans";
import Members_Profile from "./Member/Components/Members_Profile";
import MemberOnboardingGuard from "./Member/Components/MemberOnboardingGuard";
import MemberLayout from "./Member/Components/MemberLayout";
import RequireRole from "./utils/RequireRole";

// Helper to wrap a member-portal element with the onboarding guard so that
// members with is_email_dummy or is_temporary are forced through setup
// before they can use the rest of the app.
const memberGuarded = (el) => <MemberOnboardingGuard>{el}</MemberOnboardingGuard>;

// Per-portal role guards. Anyone without an authenticated session is sent to
// /Login; anyone whose account.role does not match is sent to the landing page.
// Secretary has its own portal, separate from BOD.
const bookkeeperGuarded = (el) => <RequireRole allow="bookkeeper">{el}</RequireRole>;
const managerGuarded    = (el) => <RequireRole allow="manager">{el}</RequireRole>;
const treasurerGuarded  = (el) => <RequireRole allow="treasurer">{el}</RequireRole>;
const cashierGuarded    = (el) => <RequireRole allow="cashier">{el}</RequireRole>;
const bodGuarded        = (el) => <RequireRole allow="bod">{el}</RequireRole>;
const secretaryGuarded  = (el) => <RequireRole allow="secretary">{el}</RequireRole>;
import Member_Savings from "./Member/Components/Member_Savings";
import Member_StatementOfAccount from "./Member/Components/Member_StatementOfAccount";
import Loan_Services from "./Index_Pages/loan_services";
import Savings_Services from "./Index_Pages/savings_services";
import RegularSavings_Services from "./Index_Pages/regularsavings_services";
import Withdrawal from "./Index_Pages/withdrawal";
import Withdrawal_Success from "./Index_Pages/withdrawal_success";
import Deposit from "./Index_Pages/deposit";
import Deposit_Success from "./Index_Pages/deposit_success";
import Treasurer_Dashboard from "./Treasurer/Components/Treasurer_Dashboard";
import TreasurerAccounting from "./Treasurer/Components/Accounting";
import Disbursement from "./Treasurer/Components/Disbursement";
import TreasurerPayments from "./Treasurer/Components/Treasurer_Payments";
import TreasurerVault from "./Treasurer/Components/Vault";
import Cashier_Dashboard from "./Cashier/Components/Cashier_Dashboard";
import Cashier_Savings from "./Cashier/Components/Cashier_Savings";
import Savings_Details from "./Cashier/Components/Savings_Details";
import Add_Savings from "./Cashier/Components/Add_Savings";
import Open_Time_Deposit from "./Cashier/Components/Open_Time_Deposit";
import Secretary_Attendance from "./secretary/Secretary_Attendance";
import Secretary_General_Assembly from "./secretary/Secretary_General_Assembly";
import Secretary_Records from "./secretary/Secretary_Records";
import Account_Management from "./BOD/Components/Account_Management";
import Record_Details from "./BOD/Components/Record_Details";
import BOD_Manage_Member from "./BOD/Components/Manage-Member";
import Treasurer_Approval from "./Treasurer/Components/Treasurer_Approval";
import Treasurer_ApprovalDetails from "./Treasurer/Components/Treasurer_ApprovalDetails";
import Cashier_CBU from "./Cashier/Components/Cashier_CBU";
import Cashier_CBU_Exit_Payout from "./Cashier/Components/Cashier_CBU_Exit_Payout";
import Cashier_CBU_Deposit from "./Cashier/Components/Cashier_CBU_Deposit";
import Cashier_Withdrawals from "./Cashier/Components/Cashier_Withdrawals";
import Cashier_Payments from "./Cashier/Components/Cashier_Payments";
import Cashier_Disbursement from "./Cashier/Components/Cashier_Disbursement";
import Cashier_MembershipPayments from "./Cashier/Components/Cashier_MembershipPayments";
import Manage_Member from "./Bookkeeper/Components/Manage-Member";
import Manager_Manage_Member from "./Manager/Components/Manage-Member";
import Manager_Manage_Loans from "./Manager/Components/Manager_Manage_Loans";
import Manager_Savings_Accounts from "./Manager/Components/Manager_Savings_Accounts";
import Manager_Savings_Details from "./Manager/Components/Manager_Savings_Details";
import Treasurer_Savings_Accounts from "./Treasurer/Components/Treasurer_Savings_Accounts";
import Treasurer_Savings_Details from "./Treasurer/Components/Treasurer_Savings_Details";
import Savings_Forms from "./LOANFORMS/Savings_Forms";
import Grocery from "./Bookkeeper/Components/Grocery";
import PosSimulator from "./Bookkeeper/Components/PosSimulator";
import Grocery_Ledger from "./Bookkeeper/Components/Grocery-Ledger";
import Cashier_Grocery from "./Cashier/Components/Cashier_Grocery";
import BOD_Manage_Loans from "./BOD/Components/Manage-Loans";
import BOD_Loan_Policies from "./BOD/Components/Loan-Policies";
import MIGSDetails from "./Bookkeeper/Components/MIGS-Details";
import Conso_Choice from "./Index_Pages/conso_choice";
import Consolidated_Up from"./LOANFORMS/Consolidated_Up";





export const router = createBrowserRouter([
    {path: "/", element: <App/>},
    {path: "/Bonus_Loan", element: memberGuarded(<Bonus_Loan/>)},
    {path: "/Consolidated_Loan", element: memberGuarded(<Consolidated_Loan/>)},
    {path: "/Emergency_Loan", element: memberGuarded(<Emergency_Loan/>)},
    {path: "/Sign_Up", element: <Sign_Up/>},
    {path: "/Login", element: <Login/>},
    {path: "/dashboard", element: bookkeeperGuarded(<Dashboard/>)},
    {path: "/records", element: bookkeeperGuarded(<Records/>)},
    {path: "/accounting", element: bookkeeperGuarded(<BookkeeperAccounting/>)},
    {path: "/audit-trail", element: bookkeeperGuarded(<AuditTrail/>)},
    {path: "/loan-application", element: bookkeeperGuarded(<LoanApplication/>)},
    {path: "/bookkeeper-loan-approval", element: bookkeeperGuarded(<BookkeeperLoanApproval/>)},
    {path: "/bookkeeper-loan-ledger/:loanId", element: bookkeeperGuarded(<LoanLedger/>)},
    {path: "/members-classification", element: bookkeeperGuarded(<MIGS/>)},
    {path: "/members-classification/evaluate", element: bookkeeperGuarded(<MIGSDetails/>)},
    {path: "/migs", element: bookkeeperGuarded(<MIGS/>)},
    {path: "/migs-evaluate", element: bookkeeperGuarded(<MIGSDetails/>)},
    {path: "/payments", element: bookkeeperGuarded(<BookkeeperPayments/>)},
    {path: "/bookkeeper-renewal-overrides", element: bookkeeperGuarded(<BookkeeperRenewalOverrides/>)},
    {path: "/bookkeeper-profile-changes", element: bookkeeperGuarded(<BookkeeperProfileChanges/>)},
    {path: "/bookkeeper-savings-transactions", element: bookkeeperGuarded(<BookkeeperSavingsTransactions/>)},
    {path: "/bookkeeper-savings-accounts", element: bookkeeperGuarded(<BookkeeperSavingsAccounts/>)},
    {path: "/bookkeeper-cbu", element: bookkeeperGuarded(<Bookkeeper_CBU/>)},
    {path: "/bookkeeper-isc", element: bookkeeperGuarded(<Bookkeeper_ISC/>)},
    {path: "/bookkeeper-isc-journal", element: bookkeeperGuarded(<ISC_Journal/>)},
    {path: "/reports", element: bookkeeperGuarded(<Reports/>)},
    {path: "/loan_kiosk", element: <Loan_Kiosk/>},
    {path: "/verification", element: <Verification/>},
    {path: "/Member_Services", element: <Member_Services/>},
    {path: "/manage-loans", element: bookkeeperGuarded(<Manage_Loans/>)},
    {path: "/bookkeeper-credit-risk", element: bookkeeperGuarded(<BookkeeperCreditRisk/>)},
    {path: "/manager-credit-risk", element: managerGuarded(<ManagerCreditRisk/>)},
    {path: "/bod-credit-risk", element: bodGuarded(<BODCreditRisk/>)},
    {path: "/manage-member", element: bookkeeperGuarded(<Manage_Member/>)},
    // Shared member record. Reached from three portals' Manage Member tables
    // (Bookkeeper, BOD, Manager) and the page itself branches on ?portal= /
    // state.portal for its back link, so the guard has to allow all three --
    // bookkeeper-only sent BOD and Manager users to the landing page instead.
    {path: "/member_details", element: <RequireRole allow={["bookkeeper", "bod", "manager"]}><Member_Details/></RequireRole>},
    {path: "/membership_form", element:<Membership_Form/>},
    {path: "/BOD-dashboard", element: bodGuarded(<Dashboard_BOD/>)},
    {path: "/member-approvals", element: bodGuarded(<Member_Approvals/>)},
    {path: "/member-approvals/:id", element: bodGuarded(<MemberApprovalDetails/>)},
    {path: "/manager-dashboard", element: managerGuarded(<M_Dashboard/>)},
    {path: "/manager-manage-member", element: managerGuarded(<Manager_Manage_Member/>)},
    {path: "/manager-manage-loans", element: managerGuarded(<Manager_Manage_Loans/>)},
    {path: "/manager-savings-accounts", element: managerGuarded(<Manager_Savings_Accounts/>)},
    {path: "/manager-savings-accounts/:id", element: managerGuarded(<Manager_Savings_Details/>)},
    {path: "/manager-loan-ledger/:loanId", element: managerGuarded(<LoanLedger/>)},
    {path: "/loan-approval", element: managerGuarded(<Loan_Approval/>)},
    {path: "/manager-reports", element: managerGuarded(<Manager_Reports/>)},
    {path: "/role_selection", element:<Role_Selection/>},
    {path: "/memberlogin", element:<MemberLogin/>},
    {path: "/forgot-password", element:<ForgotPassword/>},
    {path: "/verify-reset-code", element:<VerifyResetCode/>},
    {path: "/reset-password", element:<ResetPassword/>},
    {path: "/loan-approval/:id", element: managerGuarded(<LoanApprovalDetails/>)},
    {path: "/bookkeeper-loan-approval/:id", element: bookkeeperGuarded(<LoanApprovalDetails/>)},
    {
      // Layout route (no path of its own): keeps the guard and the bottom
      // nav mounted once across every Member page instead of remounting
      // per navigation. See MemberLayout.jsx.
      element: <MemberLayout />,
      children: [
        {path: "/member-dashboard", element: <Member_Dashboard/>},
        {path: "/member-loans", element: <Member_Loans/>},
        {path: "/member-apply-loans", element: <Member_ApplyLoans/>},
        // Loan Lifecycle was merged into My Loans; keep old links working.
        {path: "/member-lifecycle", element: <Navigate to="/member-loans" replace/>},
        {path: "/members-profile", element: <Members_Profile/>},
        {path: "/member-savings", element: <Member_Savings/>},
        {path: "/member-statement-of-account", element: <Member_StatementOfAccount/>},
      ],
    },
    {path: "/loan_services", element:<Loan_Services/>},
    {path: "/savings_services", element:<Savings_Services/>},
    {path: "/regularsavings_services", element:<RegularSavings_Services/>},
    {path: "/withdrawal", element:<Withdrawal/>},
    {path: "/withdrawal_success", element:<Withdrawal_Success/>},
    {path: "/deposit", element:<Deposit/>},
    {path: "/deposit_success", element:<Deposit_Success/>},
    {path: "/Treasurer_Dashboard", element: treasurerGuarded(<Treasurer_Dashboard/>)},
    {path: "/treasurer-accounting", element: treasurerGuarded(<TreasurerAccounting/>)},
    {path: "/disbursement", element: treasurerGuarded(<Disbursement/>)},
    {path: "/treasurer-payments", element: treasurerGuarded(<TreasurerPayments/>)},
    {path: "/treasurer-vault", element: treasurerGuarded(<TreasurerVault/>)},
    {path: "/treasurer-savings-accounts", element: treasurerGuarded(<Treasurer_Savings_Accounts/>)},
    {path: "/treasurer-savings-accounts/:id", element: treasurerGuarded(<Treasurer_Savings_Details/>)},
    {path: "/Cashier_Dashboard", element: cashierGuarded(<Cashier_Dashboard/>)},
    {path: "/Cashier_NonMember_Bonus", element: cashierGuarded(<Bonus_Loan staffIntake/>)},
    {path: "/Cashier_Savings", element: cashierGuarded(<Cashier_Savings/>)},
    {path: "/add_savings", element: cashierGuarded(<Add_Savings/>)},
    {path: "/open_time_deposit", element: cashierGuarded(<Open_Time_Deposit/>)},
    {path: "/Savings_Details/:id", element: <RequireRole allow={["cashier", "bookkeeper"]}><Savings_Details/></RequireRole>},
    {path: "/Secretary_Attendance", element: secretaryGuarded(<Secretary_Attendance/>)},
    {path: "/Secretary_General_Assembly", element: secretaryGuarded(<Secretary_General_Assembly/>)},
    {path: "/Secretary_Records", element: secretaryGuarded(<Secretary_Records/>)},
    {path: "/bod-manage-member", element: bodGuarded(<BOD_Manage_Member/>)},
    {path: "/bod-loan-approvals", element: bodGuarded(<BOD_Loan_Approval/>)},
    {path: "/bod-loan-approval/:id", element: bodGuarded(<LoanApprovalDetails/>)},
    {path: "/bod-audit-log", element: bodGuarded(<BOD_Audit_Log/>)},
    {path: "/manager-audit-log", element: managerGuarded(<Manager_Audit_Log/>)},
    {path: "/treasurer-audit-log", element: treasurerGuarded(<Treasurer_Audit_Log/>)},
    {path: "/cashier-audit-log", element: cashierGuarded(<Cashier_Audit_Log/>)},
    {path: "/bookkeeper-receipts", element: bookkeeperGuarded(<StaffReceiptsPage role="bookkeeper"/>)},
    {path: "/bod-receipts", element: bodGuarded(<StaffReceiptsPage role="bod"/>)},
    {path: "/manager-receipts", element: managerGuarded(<StaffReceiptsPage role="manager"/>)},
    {path: "/treasurer-receipts", element: treasurerGuarded(<StaffReceiptsPage role="treasurer"/>)},
    {path: "/bod-manage-loans", element: bodGuarded(<BOD_Manage_Loans/>)},
    {path: "/bod-loan-policies", element: bodGuarded(<BOD_Loan_Policies/>)},
    {path: "/bod-account-management", element: bodGuarded(<Account_Management/>)},
    {path: "/bod-termination", element: bodGuarded(<Account_Management terminationOnly/>)},
    {path: "/secretary-record-details/:id", element: secretaryGuarded(<Record_Details backPath="/Secretary_Records"/>)},
    {path: "/treasurer-approval", element: treasurerGuarded(<Treasurer_Approval/>)},
    {path:"/treasurer-approval/:id", element: treasurerGuarded(<Treasurer_ApprovalDetails/>)},
    {path: "/Cashier_CBU", element: cashierGuarded(<Cashier_CBU/>)},
    {path: "/Cashier_CBU_Exit_Payout", element: cashierGuarded(<Cashier_CBU_Exit_Payout/>)},
    {path: "/Cashier_CBU_Deposit/:memberId", element: cashierGuarded(<Cashier_CBU_Deposit/>)},
    {path: "/Cashier_Withdrawals", element: cashierGuarded(<Cashier_Withdrawals/>)},
    {path: "/Cashier_Payments", element: cashierGuarded(<Cashier_Payments/>)},
    {path: "/Cashier_Disbursement", element: cashierGuarded(<Cashier_Disbursement/>)},
    {path: "/Cashier_MembershipPayments", element: cashierGuarded(<Cashier_MembershipPayments/>)},
    {path: "/cashier-membership-payments", element: cashierGuarded(<Cashier_MembershipPayments/>)},
    {path: "/capital-build-up", element: cashierGuarded(<Cashier_CBU/>)},
    {path: "/withdrawals", element: cashierGuarded(<Cashier_Withdrawals/>)},
    {path: "/cashier-withdrawals", element: cashierGuarded(<Cashier_Withdrawals/>)},
    {path: "/payments-cashier", element: cashierGuarded(<Cashier_Payments/>)},
    {path: "/cashier-payments", element: cashierGuarded(<Cashier_Payments/>)},
    {path: "/cashier-disbursement", element: cashierGuarded(<Cashier_Disbursement/>)},
    {path: "/savings_forms", element:<Savings_Forms/>},
    {path: "/grocery", element: bookkeeperGuarded(<Grocery/>)},
    {path: "/grocery-ledger", element: bookkeeperGuarded(<Grocery_Ledger/>)},
    {path: "/dev/pos-simulator", element:<PosSimulator/>},
    {path: "/Cashier_Grocery", element: cashierGuarded(<Cashier_Grocery/>)},
    {path:"/conso_choice", element:<Conso_Choice/>},
    {path:"/Consolidated_Up", element:<Consolidated_Up/>},

    // Catch-all: any unknown path redirects to landing so unauthenticated
    // users never see React Router's default 404 boundary.
    {path: "*", element: <Navigate to="/" replace/>},
]);