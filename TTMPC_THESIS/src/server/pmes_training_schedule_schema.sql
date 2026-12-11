-- PMES shared schedule — schema and BOD-only access.
-- Apply in Supabase only after confirming public.is_bod_account() exists.
-- That helper is defined in loan_fee_policies_schema.sql.
-- This migration creates no schedule row; the BOD will enter the first schedule.

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.is_bod_account()') IS NULL THEN
    RAISE EXCEPTION
      'Required function public.is_bod_account() is missing. Apply loan_fee_policies_schema.sql first.';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.pmes_schedule (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton IS TRUE),
  schedule_date DATE NOT NULL,
  start_time TIME WITHOUT TIME ZONE NOT NULL,
  venue TEXT NOT NULL CHECK (btrim(venue) <> ''),
  details TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID
);

ALTER TABLE public.pmes_schedule ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.pmes_schedule FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.pmes_schedule TO authenticated, service_role;

DROP POLICY IF EXISTS pmes_schedule_bod_select ON public.pmes_schedule;
CREATE POLICY pmes_schedule_bod_select
ON public.pmes_schedule
FOR SELECT
TO authenticated
USING (public.is_bod_account());

DROP POLICY IF EXISTS pmes_schedule_bod_insert ON public.pmes_schedule;
CREATE POLICY pmes_schedule_bod_insert
ON public.pmes_schedule
FOR INSERT
TO authenticated
WITH CHECK (public.is_bod_account());

DROP POLICY IF EXISTS pmes_schedule_bod_update ON public.pmes_schedule;
CREATE POLICY pmes_schedule_bod_update
ON public.pmes_schedule
FOR UPDATE
TO authenticated
USING (public.is_bod_account())
WITH CHECK (public.is_bod_account());

CREATE OR REPLACE FUNCTION public.stamp_pmes_schedule_actor()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.updated_by := auth.uid();
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stamp_pmes_schedule_actor ON public.pmes_schedule;
CREATE TRIGGER trg_stamp_pmes_schedule_actor
BEFORE INSERT OR UPDATE ON public.pmes_schedule
FOR EACH ROW
EXECUTE FUNCTION public.stamp_pmes_schedule_actor();

REVOKE EXECUTE ON FUNCTION public.stamp_pmes_schedule_actor() FROM PUBLIC, anon, authenticated;

COMMIT;
