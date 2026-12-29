/**
 * The approval card a WhatsApp, CRM or Outreach proposal shows in the sidebar. Proposals use the
 * existing `custom_channel_action`; what the card shows travels in payload.card, and what runs on
 * Approve in the rest of payload. Nothing runs before Approve, and nothing here ever starts a campaign.
 * No server code, so the card component shares these types.
 */
export type CardFacts = {
  facts: { label: string; value: string }[];
  messages?: { heading: string; body: string }[];
  warnings?: string[];
  /** what Approve does, in one line */
  note: string;
  result_route?: string;
  result_label?: string;
};

export type ChannelProposal = {
  type: 'custom_channel_action';
  channel: 'whatsapp' | 'crm' | 'outreach';
  action_name: 'create_campaign_draft' | 'set_deal_stage' | 'create_outreach_draft';
  entity_id?: string | null;
  /** the card's title */
  entity_label: string;
  payload: Record<string, unknown> & { card: CardFacts };
  summary: string;
};

export function proposal(p: Omit<ChannelProposal, 'type' | 'summary' | 'entity_label'> & { title: string }): ChannelProposal {
  const { title, ...rest } = p;
  return { type: 'custom_channel_action', ...rest, entity_label: title.slice(0, 240), summary: title.slice(0, 240) };
}

/** What the model is told: the card is up. The card's contents aren't repeated back to it. */
export function staged(card: ChannelProposal) {
  return {
    ok: true,
    data: {
      status: 'approval_card_staged',
      title: card.entity_label,
      warnings: card.payload.card.warnings ?? [],
      note: `${card.payload.card.note} Tell the person to check the card and press Approve. Nothing has been saved yet.`,
    },
    pendingAction: card,
  };
}

export const refuse = (error: string, data?: Record<string, unknown>) => ({ ok: false, error, data: { error, ...data } });
