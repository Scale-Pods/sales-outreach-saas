-- Migration 065: public bucket for images inside email bodies.
--
-- Images in emails must be reachable by the recipient's mail client without signing in, so the
-- bucket is public-read (served from /storage/v1/object/public/email-images/...).
-- Writes are limited: only signed-in members of a workspace may add or remove files, and only
-- inside their own workspace's folder ("{workspace_id}/..."). There is no SELECT policy, so
-- nobody can list another workspace's files through the API; public URLs still work.
-- Limits: 2 MB per file; PNG, JPEG and GIF only (the formats every mail client shows;
-- the editor converts WebP and other formats to JPEG/PNG before upload).

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('email-images', 'email-images', true, 2097152, ARRAY['image/png', 'image/jpeg', 'image/gif'])
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Workspace members upload email images" ON storage.objects;
CREATE POLICY "Workspace members upload email images"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'email-images'
    AND (storage.foldername(name))[1] IN (
      SELECT ws_id::text FROM public.get_user_workspace_ids((SELECT auth.uid())) AS ws_id
    )
  );

DROP POLICY IF EXISTS "Workspace members delete email images" ON storage.objects;
CREATE POLICY "Workspace members delete email images"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'email-images'
    AND (storage.foldername(name))[1] IN (
      SELECT ws_id::text FROM public.get_user_workspace_ids((SELECT auth.uid())) AS ws_id
    )
  );
