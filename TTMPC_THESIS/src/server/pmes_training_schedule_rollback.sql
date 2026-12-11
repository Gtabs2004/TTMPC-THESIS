-- PMES shared schedule rollback.
-- Run only after reviewing this script and exporting the active schedule.
-- The schedule table is renamed to a restricted backup instead of dropped.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.pmes_schedule') IS NULL THEN
    RAISE EXCEPTION 'public.pmes_schedule does not exist; nothing to roll back.';
  END IF;

  IF to_regclass('public.pmes_schedule_rollback_backup') IS NOT NULL THEN
    RAISE EXCEPTION
      'public.pmes_schedule_rollback_backup already exists. Preserve it and choose a new backup name before continuing.';
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_stamp_pmes_schedule_actor ON public.pmes_schedule;
DROP FUNCTION IF EXISTS public.stamp_pmes_schedule_actor();

DROP POLICY IF EXISTS pmes_schedule_bod_select ON public.pmes_schedule;
DROP POLICY IF EXISTS pmes_schedule_bod_insert ON public.pmes_schedule;
DROP POLICY IF EXISTS pmes_schedule_bod_update ON public.pmes_schedule;

REVOKE ALL ON TABLE public.pmes_schedule FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE public.pmes_schedule RENAME TO pmes_schedule_rollback_backup;
ALTER TABLE public.pmes_schedule_rollback_backup DISABLE ROW LEVEL SECURITY;

COMMIT;
