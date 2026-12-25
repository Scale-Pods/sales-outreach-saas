#!/usr/bin/env bash
# Tests 083 to 085 on a throwaway EMPTY Postgres database.
# Usage: PSQL="psql -h /tmp/pg -p 5432 -d emptydb" bash scripts/sql/run_security_and_cycle_test.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
PSQL=${PSQL:-psql}
M=supabase/migrations/email
run() { $PSQL -v ON_ERROR_STOP=1 -q "$@"; }
run -f scripts/sql/test_tenant_isolation_setup.sql
{
  sed -n '/CREATE TABLE IF NOT EXISTS public.workspace_ai_credits/,/^);/p' $M/046_ai_credits_and_kb.sql
  sed -n '/CREATE TABLE IF NOT EXISTS public.ai_credit_ledger/,/^);/p' $M/046_ai_credits_and_kb.sql
  echo "create unique index if not exists uq_test_ledger on public.ai_credit_ledger(workspace_id, idempotency_key);"
  sed -n '/CREATE OR REPLACE FUNCTION public.ensure_workspace_ai_credits/,/GRANT EXECUTE ON FUNCTION public.ensure_workspace_ai_credits/p' $M/046_ai_credits_and_kb.sql
  cat $M/056_central_credit_charges.sql
  echo "insert into public.workspace_subscriptions values ('a0000000-0000-0000-0000-000000000000','pro_monthly','active','sub_live', to_timestamp(1760000000), now() + interval '1 day');"
} | run
run -f scripts/sql/test_tenant_isolation_before.sql
for f in 083_tenant_isolation_lockdown 084_tenant_isolation_after_release 085_credits_follow_plan_renewal; do
  run -f $M/$f.sql
  run -f $M/$f.sql   # safe to run twice
done
run -f scripts/sql/test_tenant_isolation.sql
run -f scripts/sql/test_credit_cycle.sql
