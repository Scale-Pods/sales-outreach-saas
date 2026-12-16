/**
 * Non-secret columns of `email_accounts` that are safe to return to the browser.
 * Never add `credentials_encrypted` or any token/password column here.
 */
export const SAFE_EMAIL_ACCOUNT_COLUMNS = [
  'id',
  'workspace_id',
  'user_id',
  'email',
  'display_name',
  'provider',
  'esp_type',
  'smtp_host',
  'smtp_port',
  'imap_host',
  'imap_port',
  'imap_enabled',
  'daily_send_limit',
  'emails_sent_today',
  'consecutive_hard_bounces',
  'is_active',
  'status',
  'connection_status',
  'pause_reason',
  'last_error',
  'token_expires_at',
  'oauth_scopes',
  'dns_health',
  'dkim_selector',
  'last_sent_at',
  'last_synced_at',
  'updated_at',
].join(', ');
