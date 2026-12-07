import { createAdminClient } from '@/lib/email/supabase/admin';
import { OAUTH_SCOPES } from '@/lib/email/google';

export type SupportedChannel = 'email' | 'whatsapp' | 'voice';

export interface ChannelDiagnosticAccount {
  id: string;
  channel: SupportedChannel;
  address: string;
  displayName: string | null;
  provider: string;
  espType: string | null;
  status: string;
  connectionStatus: string;
  isActive: boolean;
  dailySendLimit: number;
  emailsSentToday: number;
  consecutiveHardBounces: number;
  pauseReason: string | null;
  lastError: string | null;
  tokenExpiresAt: string | null;
  grantedScopes: string[];
  scopesSource: 'stored' | 'default_oauth_config' | 'not_applicable';
  dnsHealth: Record<string, unknown> | null;
  dkimSelector: string | null;
  smtpHost: string | null;
  smtpPort: number | null;
  imapHost: string | null;
  imapPort: number | null;
  imapEnabled: boolean;
  lastSentAt: string | null;
  lastSyncedAt: string | null;
  updatedAt: string;
}

export interface ChannelErrorEvent {
  id: string;
  channel: SupportedChannel;
  provider: string | null;
  accountId: string | null;
  eventType: string;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface ChannelQuotaSummary {
  channel: SupportedChannel;
  planTier: string;
  accountsUsed: number;
  accountsLimit: number;
  dailyCapacityTotal: number;
  dailySentTodayTotal: number;
  monthlyLimit: number;
  monthlyUsed: number;
}

export interface ChannelAdapter {
  readonly channel: SupportedChannel;
  diagnose(workspaceId: string): Promise<ChannelDiagnosticAccount[]>;
  getRecentErrors(workspaceId: string): Promise<ChannelErrorEvent[]>;
  getQuota(workspaceId: string): Promise<ChannelQuotaSummary>;
}

const SAFE_EMAIL_ACCOUNT_COLUMNS = [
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

/**
 * Email Channel Adapter (Gmail OAuth + SMTP/IMAP).
 * Strictly selects non-secret metadata columns and NEVER decrypts `credentials_encrypted`.
 */
export class EmailChannelAdapter implements ChannelAdapter {
  public readonly channel: SupportedChannel = 'email';

  async diagnose(workspaceId: string): Promise<ChannelDiagnosticAccount[]> {
    const publicDb = createAdminClient();
    const { data, error } = await publicDb
      .from('email_accounts')
      .select(SAFE_EMAIL_ACCOUNT_COLUMNS)
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: true });

    if (error) {
      throw new Error(`EmailChannelAdapter.diagnose failed: ${error.message}`);
    }

    return ((data || []) as any[]).map((row) => {
      const isOAuth = row.provider === 'google_oauth';
      const storedScopes = Array.isArray(row.oauth_scopes)
        ? row.oauth_scopes.filter((s: unknown): s is string => typeof s === 'string' && s.length > 0)
        : [];
      const grantedScopes = isOAuth
        ? storedScopes.length > 0
          ? storedScopes
          : [...OAUTH_SCOPES]
        : [];
      const scopesSource: ChannelDiagnosticAccount['scopesSource'] = !isOAuth
        ? 'not_applicable'
        : storedScopes.length > 0
        ? 'stored'
        : 'default_oauth_config';

      return {
        id: row.id,
        channel: 'email',
        address: row.email,
        displayName: row.display_name || null,
        provider: row.provider,
        espType: row.esp_type || null,
        status: row.status || 'unknown',
        connectionStatus: row.connection_status || row.status || 'unknown',
        isActive: Boolean(row.is_active),
        dailySendLimit: Number(row.daily_send_limit || 0),
        emailsSentToday: Number(row.emails_sent_today || 0),
        consecutiveHardBounces: Number(row.consecutive_hard_bounces || 0),
        pauseReason: row.pause_reason || null,
        lastError: row.last_error || null,
        tokenExpiresAt: row.token_expires_at || null,
        grantedScopes,
        scopesSource,
        dnsHealth:
          row.dns_health && typeof row.dns_health === 'object'
            ? (row.dns_health as Record<string, unknown>)
            : null,
        dkimSelector: row.dkim_selector || null,
        smtpHost: row.smtp_host || null,
        smtpPort: row.smtp_port ?? null,
        imapHost: row.imap_host || null,
        imapPort: row.imap_port ?? null,
        imapEnabled: row.imap_enabled !== false,
        lastSentAt: row.last_sent_at || null,
        lastSyncedAt: row.last_synced_at || null,
        updatedAt: row.updated_at,
      };
    });
  }

  async getRecentErrors(workspaceId: string): Promise<ChannelErrorEvent[]> {
    const opsDb = createAdminClient().schema('ops');
    const { data, error } = await opsDb
      .from('connection_events')
      .select('id, channel, provider, account_id, event_type, error_code, error_message, created_at')
      .eq('workspace_id', workspaceId)
      .eq('channel', 'email')
      .order('created_at', { ascending: false })
      .limit(50);

    if (error) {
      throw new Error(`EmailChannelAdapter.getRecentErrors failed: ${error.message}`);
    }

    return ((data || []) as any[]).map((row) => ({
      id: row.id,
      channel: 'email',
      provider: row.provider || null,
      accountId: row.account_id || null,
      eventType: row.event_type,
      errorCode: row.error_code || null,
      errorMessage: row.error_message || null,
      createdAt: row.created_at,
    }));
  }

  async getQuota(workspaceId: string): Promise<ChannelQuotaSummary> {
    const publicDb = createAdminClient();
    const monthKey = new Date().toISOString().slice(0, 7);

    const [accountsRes, quotaRes, usageRes] = await Promise.all([
      publicDb
        .from('email_accounts')
        .select('id, is_active, daily_send_limit, emails_sent_today')
        .eq('workspace_id', workspaceId),
      publicDb
        .from('workspace_quotas')
        .select('plan_tier, max_email_accounts, max_monthly_sends')
        .eq('workspace_id', workspaceId)
        .maybeSingle(),
      publicDb
        .from('workspace_usage')
        .select('emails_sent_this_month')
        .eq('workspace_id', workspaceId)
        .eq('month_year', monthKey)
        .maybeSingle(),
    ]);

    const accounts = (accountsRes.data || []) as any[];
    const dailyCapacityTotal = accounts.reduce(
      (sum, a) => sum + (a.is_active ? Number(a.daily_send_limit || 0) : 0),
      0
    );
    const dailySentTodayTotal = accounts.reduce(
      (sum, a) => sum + Number(a.emails_sent_today || 0),
      0
    );

    return {
      channel: 'email',
      planTier: quotaRes.data?.plan_tier || 'free',
      accountsUsed: accounts.length,
      accountsLimit: Number(quotaRes.data?.max_email_accounts || 1),
      dailyCapacityTotal,
      dailySentTodayTotal,
      monthlyLimit: Number(quotaRes.data?.max_monthly_sends || 500),
      monthlyUsed: Number(usageRes.data?.emails_sent_this_month || 0),
    };
  }
}

export function getChannelAdapters(): ChannelAdapter[] {
  return [new EmailChannelAdapter()];
}
