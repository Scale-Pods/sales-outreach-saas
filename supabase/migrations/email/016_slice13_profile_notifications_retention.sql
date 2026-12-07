-- Migration 016: Slice 13 — User Profiles, Reply Notifications, AI Multimodal Storage & 30-Day Retention

-- 1. User Profiles table (personal preferences per authenticated user)
CREATE TABLE IF NOT EXISTS public.user_profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text,
  default_timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own profile" ON public.user_profiles;
CREATE POLICY "Users can manage own profile"
  ON public.user_profiles
  FOR ALL
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- 2. Workspace Reply Notification Settings
CREATE TABLE IF NOT EXISTS public.workspace_notification_settings (
  workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,
  notify_email text,
  notify_on_positive boolean NOT NULL DEFAULT true,
  notify_on_negative boolean NOT NULL DEFAULT false,
  notify_on_ooo boolean NOT NULL DEFAULT false,
  notify_on_all_replies boolean NOT NULL DEFAULT false,
  notify_on_disconnect boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.workspace_notification_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can manage notification settings" ON public.workspace_notification_settings;
CREATE POLICY "Workspace members can manage notification settings"
  ON public.workspace_notification_settings
  FOR ALL
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT public.get_user_workspace_ids()));

-- 3. Reply Notification Dispatch Logs (deduplicates alerts per inbound message)
CREATE TABLE IF NOT EXISTS public.reply_notification_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  message_key text NOT NULL,
  campaign_id uuid,
  lead_email text,
  notify_email text NOT NULL,
  category text NOT NULL CHECK (category IN ('positive', 'negative', 'ooo', 'all', 'test')),
  detected_intent text,
  status text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'skipped_no_inbox', 'failed')),
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, message_key)
);

CREATE INDEX IF NOT EXISTS idx_reply_notification_logs_ws
  ON public.reply_notification_logs (workspace_id, created_at DESC);

ALTER TABLE public.reply_notification_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Workspace members can view notification logs" ON public.reply_notification_logs;
CREATE POLICY "Workspace members can view notification logs"
  ON public.reply_notification_logs
  FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT public.get_user_workspace_ids()));

-- 4. AI Agent 30-Day Retention, Model Routing Metadata & Multimodal Uploads
ALTER TABLE public.ai_agent_sessions
  ADD COLUMN IF NOT EXISTS expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 days');

UPDATE public.ai_agent_sessions
SET expires_at = COALESCE(created_at, now()) + interval '30 days'
WHERE expires_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_ai_agent_sessions_expires_at
  ON public.ai_agent_sessions (expires_at);

ALTER TABLE public.ai_agent_messages
  ADD COLUMN IF NOT EXISTS model_used text,
  ADD COLUMN IF NOT EXISTS attachments jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS public.ai_agent_uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  session_id uuid REFERENCES public.ai_agent_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  file_size integer NOT NULL DEFAULT 0,
  kind text NOT NULL CHECK (kind IN ('image', 'document', 'audio')),
  storage_path text NOT NULL,
  extracted_text text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 days')
);

CREATE INDEX IF NOT EXISTS idx_ai_agent_uploads_ws_expires
  ON public.ai_agent_uploads (workspace_id, user_id, expires_at);

ALTER TABLE public.ai_agent_uploads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own workspace uploads" ON public.ai_agent_uploads;
CREATE POLICY "Users can manage own workspace uploads"
  ON public.ai_agent_uploads
  FOR ALL
  TO authenticated
  USING (
    workspace_id IN (SELECT public.get_user_workspace_ids())
    AND user_id = auth.uid()
  )
  WITH CHECK (
    workspace_id IN (SELECT public.get_user_workspace_ids())
    AND user_id = auth.uid()
  );

-- Strengthen strict user + workspace isolation on personal AI sessions & messages
DROP POLICY IF EXISTS "Workspace members can manage ai agent sessions" ON public.ai_agent_sessions;
CREATE POLICY "Workspace members can manage own ai agent sessions"
  ON public.ai_agent_sessions
  FOR ALL
  TO authenticated
  USING (
    workspace_id IN (SELECT public.get_user_workspace_ids())
    AND user_id = auth.uid()
  )
  WITH CHECK (
    workspace_id IN (SELECT public.get_user_workspace_ids())
    AND user_id = auth.uid()
  );

DROP POLICY IF EXISTS "Workspace members can manage ai agent messages" ON public.ai_agent_messages;
CREATE POLICY "Workspace members can manage own ai agent messages"
  ON public.ai_agent_messages
  FOR ALL
  TO authenticated
  USING (
    workspace_id IN (SELECT public.get_user_workspace_ids())
    AND EXISTS (
      SELECT 1
      FROM public.ai_agent_sessions s
      WHERE s.id = ai_agent_messages.session_id
        AND s.workspace_id = ai_agent_messages.workspace_id
        AND s.user_id = auth.uid()
    )
  )
  WITH CHECK (
    workspace_id IN (SELECT public.get_user_workspace_ids())
    AND EXISTS (
      SELECT 1
      FROM public.ai_agent_sessions s
      WHERE s.id = ai_agent_messages.session_id
        AND s.workspace_id = ai_agent_messages.workspace_id
        AND s.user_id = auth.uid()
    )
  );

-- Create private Storage bucket for AI multimodal uploads (idempotent)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'ai-agent-uploads',
  'ai-agent-uploads',
  false,
  15728640,
  ARRAY[
    'image/png',
    'image/jpeg',
    'image/webp',
    'text/plain',
    'text/markdown',
    'text/csv',
    'application/json',
    'audio/webm',
    'audio/mpeg',
    'audio/wav',
    'audio/mp4'
  ]
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Workspace members can access own ai-agent-uploads" ON storage.objects;
CREATE POLICY "Workspace members can access own ai-agent-uploads"
  ON storage.objects
  FOR ALL
  TO authenticated
  USING (
    bucket_id = 'ai-agent-uploads'
    AND (storage.foldername(name))[1] IN (SELECT id::text FROM public.workspaces WHERE id IN (SELECT public.get_user_workspace_ids()))
  )
  WITH CHECK (
    bucket_id = 'ai-agent-uploads'
    AND (storage.foldername(name))[1] IN (SELECT id::text FROM public.workspaces WHERE id IN (SELECT public.get_user_workspace_ids()))
  );
