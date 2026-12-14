-- =============================================================================
-- ScalePods Email Notifications & Test/E2E Artifact Review Script
-- =============================================================================
-- SAFE BY DEFAULT:
--   1. Run the SELECT queries below first to inspect every matching row.
--   2. Every DELETE statement at the bottom is commented out (`-- DELETE ...`)
--      so nothing mutates unless you explicitly uncomment & execute it inside a
--      transaction after verifying the SELECT output.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- PART A: READ-ONLY INSPECTION (SELECT FIRST)
-- -----------------------------------------------------------------------------

-- 1. Notification Recipients (check for synthetic test emails or test workspaces)
SELECT
  nr.id,
  nr.workspace_id,
  w.name AS workspace_name,
  nr.scope,
  nr.campaign_id,
  nr.email,
  nr.status,
  nr.categories,
  nr.created_at
FROM public.notification_recipients nr
LEFT JOIN public.workspaces w ON w.id = nr.workspace_id
ORDER BY nr.created_at DESC;

-- 2. Notification Deliveries Outbox (check for test/.internal or verification runs)
SELECT
  nd.id,
  nd.workspace_id,
  w.name AS workspace_name,
  nd.category,
  nd.purpose,
  nd.recipient_email,
  nd.status,
  nd.attempts,
  nd.last_error,
  nd.created_at
FROM public.notification_deliveries nd
LEFT JOIN public.workspaces w ON w.id = nd.workspace_id
ORDER BY nd.created_at DESC
LIMIT 100;

-- 3. System Mailer Events Telemetry
SELECT
  id,
  event_type,
  provider,
  purpose,
  error_message,
  created_at
FROM public.system_mailer_events
ORDER BY created_at DESC
LIMIT 100;

-- 4. Test / Ephemeral Workspaces (synthetic .internal owners or test/slice names)
SELECT
  w.id AS workspace_id,
  w.name AS workspace_name,
  w.owner_id,
  u.email AS owner_email,
  w.created_at
FROM public.workspaces w
LEFT JOIN auth.users u ON u.id = w.owner_id
WHERE
  u.email ILIKE '%.internal'
  OR u.email ILIKE '%@example.com'
  OR u.email IN ('test@test.com')
  OR w.name ~* '^(e2e|slice ?[0-9]+|rls_tester|zap\.test|test''s Workspace)'
ORDER BY w.created_at DESC;

-- 5. Matching Test / Ephemeral Auth Users
--    (NOTE: Review `founder_test@scalepods.internal` separately before deleting
--    if you use that workspace for local manual QA.)
SELECT
  id AS user_id,
  email,
  created_at,
  last_sign_in_at
FROM auth.users
WHERE
  email ILIKE '%.internal'
  OR email ILIKE '%@example.com'
  OR email IN ('test@test.com')
ORDER BY created_at DESC;


-- -----------------------------------------------------------------------------
-- PART B: OPTIONAL CLEANUP (COMMENTED OUT — UNCOMMENT ONLY AFTER REVIEW)
-- -----------------------------------------------------------------------------
-- BEGIN;
--
-- -- Remove synthetic test delivery logs first
-- DELETE FROM public.notification_deliveries
-- WHERE recipient_email ILIKE '%.internal'
--    OR recipient_email ILIKE '%@example.com'
--    OR recipient_email = 'test@test.com';
--
-- -- Remove synthetic test notification recipients
-- DELETE FROM public.notification_recipients
-- WHERE email ILIKE '%.internal'
--    OR email ILIKE '%@example.com'
--    OR email = 'test@test.com';
--
-- -- Remove automated test workspaces (cascades workspace-scoped child rows).
-- -- Exclude `Founder Test's Workspace` unless you also want to reset your manual QA tenant.
-- DELETE FROM public.workspaces w
-- USING auth.users u
-- WHERE w.owner_id = u.id
--   AND w.name <> 'Founder Test''s Workspace'
--   AND (
--     u.email ILIKE '%.internal'
--     OR u.email ILIKE '%@example.com'
--     OR u.email = 'test@test.com'
--   );
--
-- -- Remove synthetic auth.users (excluding founder_test@scalepods.internal unless desired)
-- DELETE FROM auth.users
-- WHERE email <> 'founder_test@scalepods.internal'
--   AND (
--     email ILIKE '%.internal'
--     OR email ILIKE '%@example.com'
--     OR email = 'test@test.com'
--   );
--
-- COMMIT;
