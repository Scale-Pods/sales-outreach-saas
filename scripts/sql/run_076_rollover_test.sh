#!/usr/bin/env bash
# Runs the 076 credit rollover test on a throwaway local Postgres database.
# Usage: PSQL="psql -h /tmp/pg -p 5432 -d postgres" bash scripts/sql/run_076_rollover_test.sh
# The database must be empty: it gets stub roles, the 046/056 credit tables and functions, then 076 twice.
set -euo pipefail
cd "$(dirname "$0")/../.."
PSQL=${PSQL:-psql}
M=supabase/migrations/email
{
  echo "do \$\$ begin if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if; if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if; if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role; end if; end \$\$;"
  echo "create schema auth; create table auth.users(id uuid primary key);"
  echo "create table public.workspaces(id uuid primary key);"
  sed -n '/CREATE TABLE IF NOT EXISTS public.workspace_ai_credits/,/^);/p' $M/046_ai_credits_and_kb.sql
  sed -n '/CREATE TABLE IF NOT EXISTS public.ai_credit_ledger/,/^);/p' $M/046_ai_credits_and_kb.sql
  sed -n '/CREATE OR REPLACE FUNCTION public.ensure_workspace_ai_credits/,/GRANT EXECUTE ON FUNCTION public.ensure_workspace_ai_credits/p' $M/046_ai_credits_and_kb.sql
  cat $M/056_central_credit_charges.sql
} | $PSQL -v ON_ERROR_STOP=1 -q
$PSQL -v ON_ERROR_STOP=1 -q -f $M/076_credit_rollover_on_plan_change.sql
$PSQL -v ON_ERROR_STOP=1 -q -f $M/076_credit_rollover_on_plan_change.sql
$PSQL -v ON_ERROR_STOP=1 -q -f scripts/sql/verify_076_checks.sql
$PSQL -q -f scripts/sql/test_076_rollover.sql
