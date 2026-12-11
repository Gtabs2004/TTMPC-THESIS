# PMES Training Schedule Enhancement

**Status:** In progress — schedule editor fix needs user retest; Phase 8 not started  
**Scope:** Post-defense system enhancement  
**Manuscript:** Update the final manuscript separately after implementation and verification. Do not edit the manuscript as part of this development task.
**Development checkpoint:** Phase 7 shared-schedule display complete; no live database was accessed. Stopped for review before Phase 8.

## Goal

Replace the fixed, calculated PMES date with a schedule the BOD can manage based on the cooperative's actual availability, while preserving the existing application review, attendance, and membership approval rules.

## Baseline behavior before implementation

- The BOD reviews an individual Pending application and can move it to Training.
- The Training date displayed in the BOD and Secretary views is calculated from the application's creation date using the third Saturday of March/September rule.
- The Secretary's attendance view can display a `meeting_date` from an attendance log instead of the calculated date.
- The PMES invitation email uses staff-entered remarks for its schedule details; the calculated date is not reliably the email's source of truth.

Relevant implementation:

- `TTMPC_THESIS/src/BOD/Components/Member-Approvals.jsx`
- `TTMPC_THESIS/src/BOD/Components/MemberApprovalDetails.jsx`
- `TTMPC_THESIS/src/secretary/Secretary_Attendance.jsx`
- `TTMPC_THESIS/src/server/main.py`
- `TTMPC_THESIS/src/server/attendance_logs_schema.sql`

### Phase 1 discovery results

- The BOD Pending query matches `pending` in three casing variants. Proceeding an individual application to Training remains a separate BOD action; the schedule editor must not change Pending application statuses.
- The BOD Training view recognizes `Training`, `training`, `1st Training`, `1st_training`, and `training 1`. The Secretary groups Training applicants separately from those marked Absent/Rescheduled and reads both `Training` and `Rescheduled Training` attendance-log stages.
- Attendance is stored per applicant in `attendance_logs`. Membership confirmation looks for a Present value in either `status` or `attendance_status` for that application, regardless of training stage. It does not treat the schedule date as proof of attendance.
- The current confirmation code also accepts several legacy completed-training labels without the Present-log check. Preserve and test that compatibility behavior separately; do not broaden it as part of schedule management.
- The Secretary view prefers a saved attendance-log `meeting_date` over its calculated default. The BOD Training list still calculates its own display date from `created_at`; those views therefore do not currently share one authoritative schedule.
- No code, database schema, or manuscript changes were made in Phase 1.

Source references: [`Member-Approvals.jsx`](./TTMPC_THESIS/src/BOD/Components/Member-Approvals.jsx), [`MemberApprovalDetails.jsx`](./TTMPC_THESIS/src/BOD/Components/MemberApprovalDetails.jsx), [`Secretary_Attendance.jsx`](./TTMPC_THESIS/src/secretary/Secretary_Attendance.jsx), [`applicationConfirmation.py`](./TTMPC_THESIS/src/server/applicationConfirmation.py).

## Agreed product behavior

1. Add a **PMES Schedule** button to the BOD Member Approvals Pending view.
2. The button opens a modal showing the current shared PMES schedule and lets an authorized BOD user edit it.
3. The schedule includes the session date, start time, venue, and optional details for the invitation.
4. Editing the schedule does not approve, move, or assign Pending applications. The BOD continues to review each application and explicitly proceeds to Training.
5. When an application moves to Training, its invitation uses the current saved schedule.
6. When the schedule changes, apply the new schedule to:
   - applicants already in Training who have not yet recorded Present attendance; and
   - applicants moved to Training in the future.
7. Notify affected, already-invited applicants about schedule changes. Preserve completed attendance records and do not treat scheduling as attendance.
8. This first version manages one shared upcoming PMES schedule. Multiple simultaneous sessions and per-applicant session assignment are out of scope.

## Data and access design

- Create a canonical, persisted PMES schedule record rather than copying the same date into each applicant's attendance row.
- A small singleton-style schedule table is appropriate if no reusable application-settings table exists. Attendance logs remain per-applicant attendance records.
- Include schedule fields, `updated_at`, and `updated_by`. Preserve schedule changes in the existing audit mechanism if supported by its schema.
- Keep direct database access BOD-only. The authenticated schedule-read API may serve BOD and Secretary; the schedule-write API remains BOD-only. Do not rely only on hiding the button in the UI.
- Add an incremental SQL migration under `TTMPC_THESIS/src/server/`; document that it must be applied in Supabase before the feature can be used.
- The proposed migration reuses `public.is_bod_account()` from `loan_fee_policies_schema.sql` and fails explicitly if that prerequisite is missing.
- Keep email delivery errors visible to the BOD. A saved schedule must not appear to have notified everyone if some messages failed.

### Phase 2 migration result

- Added `TTMPC_THESIS/src/server/pmes_training_schedule_schema.sql` with a single shared schedule row, BOD-only RLS policies, and actor/timestamp stamping. No schedule is seeded.
- Added `TTMPC_THESIS/src/server/pmes_training_schedule_rollback.sql`. It preserves data by renaming the schedule table to a restricted backup instead of dropping it.
- Both scripts were reviewed as source. The user later reported applying the forward migration in Supabase; this was not independently verified. The rollback script has not been run.
- No application code or manuscript was changed. **Stopped for review before Phase 3.**

### Phase 3 persistence result

- Added authenticated `GET` and `PUT /api/bod/pmes-schedule` endpoints in `TTMPC_THESIS/src/server/main.py`. The GET initially allowed only BOD; Phase 7 now permits Secretary reads as well. PUT remains BOD-only.
- Added request validation for required schedule date, time, and nonblank venue, with past dates rejected. `updated_by` is taken from the verified user, not the request body.
- Added focused tests in `TTMPC_THESIS/src/server/tests/test_pmes_schedule_api.py` for unconfigured reads, successful save and normalization, non-BOD denial, invalid input, and database errors.
- Validation: `python -m pytest -q tests\test_pmes_schedule_api.py` — **6 passed**. Supabase behavior was mocked; no database was contacted. The user subsequently reported applying the migration, but the API has not yet been verified against the live database.
- The test runner was installed into the existing server virtual environment only; no dependency manifest changed.
- No UI or manuscript changes were made. **Stopped for review before Phase 4.**

### Phase 4 BOD schedule UI result

- Added the **PMES Schedule** button to the BOD-only Pending tab and a responsive view/edit modal in `TTMPC_THESIS/src/BOD/Components/Member-Approvals.jsx`.
- The modal reads and saves through the authenticated schedule API, displays an unconfigured state, and validates required date, time, and venue fields. Editing does not change application or attendance status.
- Validation: the Vite production build passed. Targeted ESLint still reports two existing unused-symbol errors (`logo`, `trainingStatus`) and four existing hook-dependency warnings in the component; no new modal lint issue was reported.
- Browser-based visual inspection was not performed. The user declined opening the local preview. The preview server was stopped afterward.
- The forward Supabase migration was reported as applied by the user; no live API/database check was performed. No invitation or existing-trainee notification behavior was added in this phase.
- No manuscript changes were made. **Stopped for review before Phase 5.**

### Phase 5 initial invitation result

- Updated `TTMPC_THESIS/src/BOD/Components/MemberApprovalDetails.jsx` to verify the authenticated shared schedule before a BOD moves an applicant from Pending to Training. If the schedule is missing or cannot be read, the status change is stopped with a clear error.
- Updated `TTMPC_THESIS/src/server/main.py` so the Training invitation reads the canonical saved schedule at send time and includes its date, time, venue, and optional details. Staff remarks are still included separately as additional notes.
- Training emails fail explicitly if no schedule is configured or the stored schedule is invalid. If email delivery fails after the application status update, the existing UI reports that failure; it does not roll back the status.
- Added mocked API tests for scheduled invitation content, HTML escaping, and the unconfigured-schedule error. Validation: **8 tests passed**; frontend production build passed. No live database was queried during implementation or validation; tests used mocked Supabase behavior.
- Targeted ESLint reports three existing unused-variable errors (`_err`, `_networkError`, `Icon`) elsewhere in `MemberApprovalDetails.jsx`; no Phase 5 additions were reported.
- No manuscript changes were made. **Stopped for review before Phase 6.**

### Phase 6 schedule-change result

- When a BOD changes the saved date, time, venue, or details, the backend finds applicants in the existing Training status variants and checks their attendance logs. Applicants with `Present` in either `status` or `attendance_status` are excluded; attendance rows are never changed.
- Only an actual schedule change triggers notifications. Saving identical values does not resend. Recipient/attendance lookup errors stop the save; after a successful save, individual delivery errors are returned rather than hidden.
- Incomplete applicants receive a dedicated schedule-change email with the new date, time, venue, and details. Missing email addresses and provider failures appear in the response with the affected application/member and reason.
- Updated the BOD schedule modal to show sent/failed counts and per-applicant failure details. The schedule remains saved when email delivery is partial or fails.
- Added mocked tests for Present exclusion through both attendance fields, partial delivery failures, unchanged schedules, and recipient-query failure. Validation: **11 tests passed**; frontend production build passed. No live database was accessed; tests used mocked Supabase behavior.
- Targeted ESLint still reports existing unused-variable errors and hook warnings in the two BOD components; no new issues were reported. The build retains its existing large-chunk warning.
- No manuscript changes were made. **Stopped for review before Phase 7.**

### Phase 7 shared-schedule display result

- The BOD Training view and Secretary Training view now read date, time, and venue from the shared schedule API. The previous third-Saturday calculations were removed from both views; missing or unavailable schedules are shown explicitly rather than replaced with calculated dates.
- The Secretary view retains recorded attendance dates for Present records and individual saved dates in the Reschedule Training tab. The BOD Reschedule tab likewise displays a saved reschedule date when available; these per-attendance records are not overwritten by the shared schedule.
- The authenticated schedule GET now permits BOD and Secretary roles; the PUT remains BOD-only. Direct database RLS policies are unchanged, and no database migration or live database access was needed.
- Added role tests for Secretary read access and denied Secretary writes. Validation: **12 tests passed**; frontend production build passed. ESLint reports existing unused-variable errors and hook warnings in the components; no new issues were reported.
- The user reports that the schedule data and fix are working in their environment. This is user-reported functional verification; the assistant did not independently access the live database.
- No manuscript changes were made. **Stopped for review before Phase 8.**

### Schedule edit reliability fix

- Updated the BOD schedule form to submit the current values from its named HTML controls, rather than relying only on React state at submit time.
- The UI now checks that the values returned by the API match the submitted schedule before leaving edit mode. A mismatch remains visible as an error instead of appearing to save successfully with the previous values.
- The user reported that in local development the editor appears, then returns to view mode after about one second. Added a client-side unchanged-value guard: a no-op form submission no longer calls the API or closes the editor, and displays an inline prompt to change a field. The cause of the timed transition has not yet been independently reproduced.
- Validation: the Vite production build passed; all **12 mocked PMES API tests passed**; `git diff --check` passed. Targeted ESLint still reports the two pre-existing unused-symbol errors (`logo`, `trainingStatus`) and three existing hook-dependency warnings in `Member-Approvals.jsx`; no new lint issue was reported.
- Browser verification and live database access were not performed. The user should retry with the updated local dev server before Phase 8 begins.
- No manuscript changes were made. **Stopped for review.**

## UI and validation

- Place the button in the Pending applications section header, without replacing the per-applicant **View Details** or **Proceed to Training** review flow.
- The modal shows the current saved date, time, venue, and details, with clear Edit, Save, and Cancel actions.
- Require a valid date and time; reject past session dates. Do not enforce the old March/September rule.
- Confirm that changing the schedule will update the upcoming PMES details for applicants who have not completed training and may send them an updated invitation.
- Provide loading, empty/unconfigured, success, and error states.

## Implementation sequence

Work in small, reviewable phases. **After each phase, stop, report the files changed and validation results, and wait for approval before starting the next phase.** Do not combine phases into one continuous edit.

1. **Discovery only — complete:** Confirmed the application and attendance status queries and documented the existing behavior above. No code or database changes were made. **Stopped for review.**
2. **Database migration — forward script reported applied:** Added and reviewed the schedule table, BOD-only authorization, and data-preserving rollback script. The user reports applying the forward migration; it has not been independently verified. **Stopped for review before Phase 3.**
3. **Schedule persistence — complete:** Added the authenticated schedule read/write API and focused tests. Reads allow BOD and Secretary; updates remain BOD-only. Validation passed; no database was contacted. **Stopped for review.**
4. **BOD modal — complete:** Added the Pending-tab button and schedule view/edit modal, connected to the persistence API. Production build passed; browser visual inspection was not performed. **Stopped for review.**
5. **Initial invitation — complete:** Verify the saved schedule before allowing the BOD to proceed to Training; the email uses the canonical saved schedule and preserves staff notes. Mocked email tests passed; no live database was queried. **Stopped for review before Phase 6.**
6. **Schedule changes — complete:** A changed shared schedule notifies incomplete Training applicants, excludes anyone with a Present attendance log, and reports partial email failures in the BOD modal. Identical schedules do not resend. Mocked tests passed; no live database was accessed. **Stopped for review before Phase 7.**
7. **Consistent display — complete:** Both views now use the shared schedule for incomplete standard Training applicants and have no calculated-date fallback. Present attendance history and individual reschedule dates remain intact. Role tests passed; no live database was accessed. **Stopped for review before Phase 8.**
8. **End-to-end verification:** Validate the full workflow, including role enforcement, database permissions, email failures, attendance preservation, and rollback readiness. **Stop and report results before any manuscript edits.**

### Stop and rollback rules

- Before each phase, record the starting worktree state and the exact files or database objects in scope. Preserve unrelated or pre-existing changes.
- Keep each phase's changes isolated and reviewable. If validation fails, stop; do not continue to later phases.
- For code, revert only the changes made in the failed phase, preserving work from earlier approved phases.
- For database work, provide and review a rollback script before applying the migration. Back up any schedule data created after migration; never drop or overwrite live schedule data as an automatic rollback.
- Do not apply a migration, send bulk notifications, or perform a production-data operation without explicit approval.
- After reporting each phase, wait for the user's go-ahead before editing the next phase.

## Acceptance criteria

- BOD can create or edit the shared PMES schedule from the Pending view.
- Editing the schedule never changes a Pending application's status.
- Proceeding an individual application to Training still requires the existing BOD review action and sends the current schedule in the invitation.
- Existing incomplete Training applicants receive the changed schedule and are notified; applicants with Present attendance retain their completed attendance.
- BOD and Secretary views display the same schedule.
- Non-BOD users cannot update the schedule, even by calling the persistence endpoint or database directly.
- Invalid or past dates are rejected, and email delivery failures are reported rather than silently treated as success.

## Final manuscript follow-up

After implementation and verification, update the final manuscript separately so it describes the delivered behavior accurately. Review the system workflow, functional requirements, database/ERD, relevant interface screenshots, and test results. Do not describe the feature as implemented until its migration and end-to-end behavior have been verified.
