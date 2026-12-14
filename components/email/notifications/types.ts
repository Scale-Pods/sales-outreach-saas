import type { NotificationCategoryKey } from '@/lib/email/notification-recipients';

export type RecipientStatus = 'pending' | 'verified' | 'disabled' | 'bouncing';

export interface NotificationRecipientItem {
  id: string;
  workspace_id: string;
  scope: 'workspace' | 'campaign';
  campaign_id: string | null;
  email: string;
  display_name: string | null;
  categories: NotificationCategoryKey[];
  status: RecipientStatus;
  verification_sent_at?: string | null;
  verified_at?: string | null;
  unsubscribed_at?: string | null;
  consecutive_failures?: number;
  last_error?: string | null;
  created_at?: string;
}

export interface CustomRoutingCampaignItem {
  id: string;
  name: string;
  notification_routing: 'inherit' | 'add' | 'override';
  recipient_count: number;
}

export interface CategoryDescriptor {
  key: NotificationCategoryKey;
  label: string;
  shortLabel: string;
  hint: string;
}

export const WORKSPACE_CATEGORY_DESCRIPTORS: CategoryDescriptor[] = [
  {
    key: 'positive',
    label: 'Positive replies',
    shortLabel: 'Positive',
    hint: 'Interested, meeting booked, or won intents.',
  },
  {
    key: 'negative',
    label: 'Negative replies',
    shortLabel: 'Negative',
    hint: 'Not interested, wrong person, or opt-outs.',
  },
  {
    key: 'ooo',
    label: 'Out of office (OOO)',
    shortLabel: 'OOO',
    hint: 'Automated out-of-office auto-responders.',
  },
  {
    key: 'all',
    label: 'All replies',
    shortLabel: 'All replies',
    hint: 'Every non-bounce prospect reply across campaigns.',
  },
  {
    key: 'disconnect',
    label: 'Account disconnects',
    shortLabel: 'Disconnects',
    hint: 'Triggers when a sending inbox needs reconnect.',
  },
];

export const CAMPAIGN_CATEGORY_DESCRIPTORS: CategoryDescriptor[] =
  WORKSPACE_CATEGORY_DESCRIPTORS.filter((d) => d.key !== 'disconnect');

export function summarizeCategories(categories: readonly string[] | null | undefined): string {
  const list = Array.isArray(categories) && categories.length > 0 ? categories : ['positive'];
  const map = new Map(WORKSPACE_CATEGORY_DESCRIPTORS.map((d) => [d.key, d.shortLabel]));
  return list.map((c) => map.get(c as NotificationCategoryKey) || c).join(' · ');
}
