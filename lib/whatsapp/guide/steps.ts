/**
 * The WhatsApp setup guide: from no number to a live campaign. Plain data and pure checks, so the
 * card, the welcome window and the tests all read the same steps. Screens named here are the ones in
 * components/whatsapp; Meta's figures match lib/ai/kb/whatsapp-articles.ts (checked December 2026).
 */

export const WA_GUIDE_STEP_IDS = ['connect', 'payment', 'verify', 'template', 'approval', 'leads', 'campaign', 'launch', 'replies'] as const;
export type WaGuideStepId = (typeof WA_GUIDE_STEP_IDS)[number];

export const WA_GUIDE_STATUSES = ['unseen', 'active', 'minimized', 'skipped', 'completed'] as const;
export type WaGuideStatus = (typeof WA_GUIDE_STATUSES)[number];
export interface WaGuideState {
  status: WaGuideStatus;
  stepId: WaGuideStepId;
}

export function normalizeWaGuideState(raw: unknown): WaGuideState {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    status: WA_GUIDE_STATUSES.includes(r.status as WaGuideStatus) ? (r.status as WaGuideStatus) : 'unseen',
    stepId: WA_GUIDE_STEP_IDS.includes(r.stepId as WaGuideStepId) ? (r.stepId as WaGuideStepId) : 'connect',
  };
}

/** What the workspace has done, read by /api/whatsapp/setup-status. */
export interface WaSetupStatus {
  /** numbers that are live */
  connected: number;
  /** numbers that are connected but need attention */
  broken: number;
  payment: boolean;
  verification: 'verified' | 'pending' | 'rejected' | 'none';
  templates: { sent: number; own: number; approved: number; pending: number; rejected: number };
  leads: boolean;
  campaigns: number;
  /** a campaign has been started at least once */
  live: boolean;
  replies: boolean;
}

/** Where "Show me" goes. `editor` opens the campaign editor on the part being explained. */
export interface WaGuidePlace {
  /** page to open; a #tab picks the settings tab */
  route: string;
  /** data-guide names, the first one on the page is highlighted */
  target: string[];
  editor?: { tab: 'flow' | 'leads'; view?: 'message' | 'preview'; select?: 'start' | 'rules' | 'step' };
  /** switch an editor that is already open to this side, without opening one */
  editorView?: 'message' | 'preview';
}

export interface WaGuideTask {
  text: string;
  place?: WaGuidePlace;
}

export interface WaGuideStep {
  id: WaGuideStepId;
  order: number;
  title: string;
  subtitle: string;
  /** how long your part takes */
  minutes: number;
  /** Meta's own review time, when there is one */
  waitText?: string;
  optional?: boolean;
  /** the main button: opens the page, and presses `press` there when it is already on screen */
  action: { label: string; place: WaGuidePlace; press?: string; pressLabel?: string };
  /** something that has to happen first, said up front */
  needs?: (s: WaSetupStatus) => string | null;
  /** things to have at hand before starting */
  ready?: string[];
  tasks: WaGuideTask[];
  tip: string;
  links?: { label: string; href: string }[];
  articles: string[];
  aiPrompt: string;
  done: (s: WaSetupStatus) => boolean;
  /** nothing to do but wait */
  waiting?: (s: WaSetupStatus) => string | null;
  /** something went wrong */
  problem?: (s: WaSetupStatus) => string | null;
}

const SETTINGS = '/dashboard/whatsapp/settings';
const CAMPAIGNS = '/dashboard/whatsapp/campaigns';
const CHATS = '/dashboard/whatsapp/messages';

const needsNumber = (s: WaSetupStatus) => (s.connected ? null : 'Connect your number first (step 1). These buttons appear after that.');

const connection = (...target: string[]): WaGuidePlace => ({ route: `${SETTINGS}#connection`, target });
const templates = (...target: string[]): WaGuidePlace => ({ route: `${SETTINGS}#templates`, target });
const editor = (e: NonNullable<WaGuidePlace['editor']>, ...target: string[]): WaGuidePlace => ({ route: CAMPAIGNS, target, editor: e });
const campaigns = (...target: string[]): WaGuidePlace => ({ route: CAMPAIGNS, target });

export const WA_GUIDE_STEPS: WaGuideStep[] = [
  {
    id: 'connect',
    order: 1,
    title: 'Connect your number with Meta',
    subtitle: 'Choose a phone number and link it in a Meta pop-up.',
    minutes: 10,
    action: { label: 'Go to Connect with Meta', pressLabel: "Open Meta's pop-up", place: connection('wa-connect-meta', 'wa-connection'), press: 'wa-connect-meta' },
    ready: [
      'A phone number that can get an SMS or a call, and is not on the WhatsApp or WhatsApp Business app. A new number is the safest.',
      'Your own Facebook login.',
      "Your business's legal name, website and address.",
      'The workspace owner or an admin has to do the setup on the Connection page.',
    ],
    tasks: [
      { text: 'Allow pop-ups for this site, then press Connect with Meta.', place: connection('wa-connect-meta', 'wa-connection') },
      { text: 'In the pop-up, sign in with Facebook.' },
      { text: 'Choose or create your business portfolio and WhatsApp account.' },
      { text: 'Type the display name (your business name) and the phone number, then the code Meta sends by SMS or call.' },
      { text: "Finish every screen. Meta may show these in a different order, and closing early means starting again." },
      { text: 'Wait about 2 minutes while ScalePods finishes. The number then shows Live.', place: connection('wa-connection') },
    ],
    tip: 'No code? Choose the voice call. Never share that code with anyone.',
    links: [{ label: 'Meta Business Suite', href: 'https://business.facebook.com' }],
    articles: ['whatsapp-connect-number', 'whatsapp-phone-verification', 'whatsapp-meta-account'],
    aiPrompt: 'Help me connect my WhatsApp Business number with Meta. Ask me about my phone number first.',
    done: (s) => s.connected > 0,
    problem: (s) => (s.broken > 0 ? 'A number needs attention. Open Connection and press Repair.' : null),
  },
  {
    id: 'payment',
    order: 2,
    title: 'Add a payment card on Meta',
    needs: needsNumber,
    subtitle: 'Meta bills you for template messages, so the card goes to Meta.',
    minutes: 3,
    action: { label: 'Go to Add payment method', pressLabel: "Open Meta's payment page", place: connection('wa-add-payment', 'wa-connection'), press: 'wa-add-payment' },
    ready: ['A Visa or Mastercard credit or debit card.', 'A login that manages the business on Meta.'],
    tasks: [
      { text: 'On Connection, press Add payment method.', place: connection('wa-add-payment', 'wa-connection') },
      { text: "In Meta's page, pick your WhatsApp account, choose Add payment method and save the card." },
      { text: 'Come back and press Check again. If Meta is slow to show it, press "I\'ve added it" in the small window the guide\'s button opened.', place: connection('wa-check-again', 'wa-connection') },
    ],
    tip: 'The card is never typed into ScalePods. Skip "Payment configurations" on Meta: that is for taking money from your customers.',
    articles: ['whatsapp-billing'],
    aiPrompt: 'How do I add a payment method for WhatsApp, and what will Meta charge me?',
    done: (s) => s.payment,
  },
  {
    id: 'verify',
    order: 3,
    title: 'Verify your business',
    needs: needsNumber,
    subtitle: 'Not needed to start. It can raise how many people you can message a day.',
    minutes: 10,
    waitText: 'Meta often takes a few working days, sometimes up to two weeks',
    optional: true,
    action: { label: 'Go to Verify now', pressLabel: "Open Meta's Security Center", place: connection('wa-verify', 'wa-connection'), press: 'wa-verify' },
    ready: [
      'A document showing your legal business name (for example a registration or tax certificate).',
      'A document showing your address or phone number (for example a utility bill).',
      'A website that shows the business name.',
    ],
    tasks: [
      { text: 'On Connection, press Verify now next to Business verification.', place: connection('wa-verify', 'wa-connection') },
      { text: "In Meta's Security Center, choose Start verification." },
      { text: 'Enter the name, address and phone exactly as on your documents, then upload them.' },
      { text: 'Carry on with the next steps while Meta reviews. Check again shows the result.', place: connection('wa-check-again', 'wa-connection') },
    ],
    tip: 'A new business can message 250 people a day. Verification is one way to reach 2,000; Meta also checks your message quality.',
    articles: ['whatsapp-business-verification', 'whatsapp-messaging-limits'],
    aiPrompt: 'How do I get my business verified by Meta, and which documents do I need?',
    done: (s) => s.verification === 'verified',
    waiting: (s) => (s.verification === 'pending' ? 'Meta is reviewing your business. Nothing to do.' : null),
    problem: (s) => (s.verification === 'rejected' ? "Meta turned it down. Open Security Center to read why, then send it again." : null),
  },
  {
    id: 'template',
    order: 4,
    title: 'Choose or write your message',
    needs: needsNumber,
    subtitle: 'WhatsApp only lets you write first with a message Meta has approved.',
    minutes: 5,
    action: { label: 'Go to Templates', place: templates('wa-template-builder', 'wa-template-list') },
    tasks: [
      { text: 'Read the three starters ScalePods added when you connected. Two offer to book a sales meeting. If that fits you, use them.', place: templates('wa-template-list') },
      { text: 'If not, write your own: under Create template, choose Marketing for sales outreach, then press Next.', place: templates('wa-template-builder') },
      { text: 'Name it, write the message, and add {{1}} where each person\'s detail goes, with a made-up sample.', place: templates('wa-template-builder') },
      { text: 'Press Add button, choose Marketing opt-out, check the preview, then press Submit for review.', place: templates('wa-template-builder') },
    ],
    tip: "Say who you are and why you're writing. Don't start or end with a {{ }} detail: Meta rejects that.",
    articles: ['whatsapp-create-template', 'whatsapp-marketing-vs-utility', 'whatsapp-template-rules'],
    aiPrompt: 'Help me write a WhatsApp template that Meta will approve. Ask what I sell first.',
    // the starters are added on connecting, so they alone don't mean a message has been chosen
    done: (s) => s.templates.own > 0 || s.campaigns > 0,
  },
  {
    id: 'approval',
    order: 5,
    title: "Wait for Meta's approval",
    needs: needsNumber,
    subtitle: 'Meta reviews each template before you can send it.',
    minutes: 1,
    waitText: 'Usually minutes, up to 24 hours',
    action: { label: 'Check template status', pressLabel: 'Check status now', place: templates('wa-template-check', 'wa-template-list'), press: 'wa-template-check' },
    tasks: [
      { text: 'On Templates, the badge shows In review, Approved or Rejected.', place: templates('wa-template-list') },
      { text: 'Press Check status to ask Meta now. ScalePods also checks every 5 minutes.', place: templates('wa-template-check') },
      { text: 'Rejected? Read the reason on the template, press Edit, fix it and submit again.', place: templates('wa-template-list') },
    ],
    tip: 'While you wait, add your leads and build the campaign. It saves with a template in review, but Start works only when every message in it is approved.',
    articles: ['whatsapp-template-rejected'],
    aiPrompt: 'Why was my WhatsApp template rejected or why is it still in review?',
    done: (s) => s.templates.approved > 0,
    waiting: (s) => (s.templates.approved === 0 && s.templates.pending > 0 ? 'Meta is reviewing your template.' : null),
    problem: (s) => (s.templates.approved === 0 && s.templates.pending === 0 && s.templates.rejected > 0 ? 'Meta rejected your template. Fix the reason and submit again.' : null),
  },
  {
    id: 'leads',
    order: 6,
    title: "Add the people you'll message",
    subtitle: 'A list with phone numbers. Only a phone column is needed.',
    minutes: 3,
    action: { label: 'Upload a list', place: editor({ tab: 'leads' }, 'wa-upload-leads') },
    ready: ['An Excel or CSV file, rows copied from a sheet, or a Google Sheet link.', 'Phone numbers with the country code, such as +91.'],
    tasks: [
      { text: 'In a new campaign, open Leads & data and press Upload leads.', place: editor({ tab: 'leads' }, 'wa-upload-leads') },
      { text: 'Add your file and check which column is the phone number.', place: editor({ tab: 'leads' }, 'wa-upload-leads') },
      { text: 'A file you upload joins the campaign when you press Create campaign. Other columns (name, company) can fill the {{ }} details.' },
      { text: 'Using a saved list instead? Create the campaign first, then press Add leads on Campaigns and pick that list.' },
    ],
    tip: 'Message people who expect to hear from you. Blocks and reports lower your daily limit.',
    articles: ['whatsapp-rules'],
    aiPrompt: 'How should my lead list look for WhatsApp, and who am I allowed to message?',
    done: (s) => s.leads,
  },
  {
    id: 'campaign',
    order: 7,
    title: 'Build your campaign in the editor',
    subtitle: 'Who gets it, when it sends, and each message in order.',
    minutes: 8,
    action: { label: 'Open the campaign editor', place: editor({ tab: 'flow', select: 'start' }, 'wa-editor-panel', 'wa-editor-start') },
    tasks: [
      { text: 'Name the campaign at the top.', place: editor({ tab: 'flow' }, 'wa-editor-name') },
      { text: 'The first box shows whose details you are previewing. Your upload joins on Create campaign; a saved list is added afterwards with Add leads.', place: editor({ tab: 'flow', select: 'start' }, 'wa-editor-panel', 'wa-editor-start') },
      { text: 'The second box is when it may send. It starts as Monday to Friday, 10:00 to 19:00. Turn on Sending limit to cap how many go a day.', place: editor({ tab: 'flow', select: 'rules' }, 'wa-editor-panel', 'wa-editor-rules') },
      { text: 'With one number it is used automatically. With more, pick it under Number; each template belongs to one number.', place: editor({ tab: 'flow', select: 'rules' }, 'wa-editor-panel') },
      { text: 'Press Step 1 and choose your template. Pick what fills each {{ }}: a column, fixed text or AI. In the starters {{2}} is your company: use Fixed text.', place: editor({ tab: 'flow', select: 'step', view: 'message' }, 'wa-editor-panel') },
      { text: 'Press + to add a follow-up and set how many days to wait. A reply stops the follow-ups.', place: editor({ tab: 'flow' }, 'wa-editor-add') },
      { text: 'Press Create campaign to save. Saving sends nothing.', place: editor({ tab: 'flow' }, 'wa-editor-save') },
    ],
    tip: 'One message and one follow-up is enough for a first campaign. A warning on a step tells you what is still missing.',
    articles: ['whatsapp-campaign-editor', 'whatsapp-create-campaign'],
    aiPrompt: 'Walk me through building my first WhatsApp campaign in the editor.',
    done: (s) => s.campaigns > 0,
  },
  {
    id: 'launch',
    order: 8,
    title: 'Test it and go live',
    subtitle: 'Send one to your own phone, then press Start.',
    minutes: 3,
    action: { label: 'Go to my campaigns', place: campaigns('wa-start-campaign', 'wa-campaign-list', 'wa-editor-back') },
    tasks: [
      { text: 'Open the campaign with Edit, select Step 1, then open Preview & test.', place: { route: CAMPAIGNS, target: ['wa-editor-preview', 'wa-edit-campaign', 'wa-editor-message', 'wa-campaign-list'], editorView: 'preview' } },
      { text: 'Check a real lead\'s message, type your own number and press Send test. Meta charges for it.', place: { route: CAMPAIGNS, target: ['wa-test-send', 'wa-editor-preview', 'wa-edit-campaign', 'wa-campaign-list'], editorView: 'preview' } },
      { text: 'Save, go back to Campaigns and press Add leads if it has none.', place: campaigns('wa-add-leads', 'wa-editor-back', 'wa-campaign-list') },
      { text: 'Press Start. Messages go out inside your days and hours, so a weekend start waits for Monday.', place: campaigns('wa-start-campaign', 'wa-editor-back', 'wa-campaign-list') },
    ],
    tip: 'Start small: turn on Sending limit for 20 to 50 a day. Meta does not deliver marketing messages to US numbers.',
    articles: ['whatsapp-go-live', 'whatsapp-campaign-not-sending'],
    aiPrompt: 'My WhatsApp campaign is ready. What should I check before I press Start?',
    done: (s) => s.live,
  },
  {
    id: 'replies',
    order: 9,
    title: 'Answer replies',
    subtitle: 'Replies arrive in Conversations, where you or AI can answer.',
    minutes: 3,
    optional: true,
    action: { label: 'Open Conversations', place: { route: CHATS, target: ['wa-conversations'] } },
    tasks: [
      { text: 'Open a chat and type. For 24 hours after their last message you can write anything; later, only a template.', place: { route: CHATS, target: ['wa-conversations'] } },
      { text: 'Want AI to draft answers? Add your company details, then set up AI replies.', place: { route: `${SETTINGS}#ai`, target: ['wa-ai-settings'] } },
      { text: 'Choose who gets an email when a lead sounds interested.', place: { route: `${SETTINGS}#alerts`, target: ['wa-alerts'] } },
    ],
    tip: 'If someone writes STOP, ScalePods blocks them for you. Take over a chat to pause AI and follow-ups.',
    articles: ['whatsapp-conversations', 'whatsapp-ai-replies'],
    aiPrompt: 'How do I handle WhatsApp replies and set up AI answers?',
    done: (s) => s.replies,
  },
];

export const getWaGuideStep = (id: WaGuideStepId): WaGuideStep => WA_GUIDE_STEPS.find((s) => s.id === id) ?? WA_GUIDE_STEPS[0];

/** Optional steps don't count against "set up". */
export const WA_REQUIRED_STEPS = WA_GUIDE_STEPS.filter((s) => !s.optional);
export const countDoneWaSteps = (s: WaSetupStatus) => WA_REQUIRED_STEPS.filter((step) => step.done(s)).length;
/** The next required step still to do after `after` (going round to the start), else null. */
export const nextWaStep = (s: WaSetupStatus, after?: WaGuideStepId): WaGuideStep | null => {
  const from = after ? WA_GUIDE_STEPS.findIndex((x) => x.id === after) + 1 : 0;
  const order = [...WA_GUIDE_STEPS.slice(from), ...WA_GUIDE_STEPS.slice(0, from)];
  return order.find((step) => step.id !== after && !step.optional && !step.done(s)) ?? null;
};
