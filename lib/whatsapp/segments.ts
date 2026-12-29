/** Groups of a campaign's people worth a follow-up, by what they did. No server or browser code. */
export const SEGMENTS = {
    clicked: { label: "Clicked a link but didn't reply", list: "clicked, no reply" },
    read: { label: "Read it but didn't reply", list: "read, no reply" },
    unread: { label: "Got it but haven't read it", list: "not read" },
} as const;
export type Segment = keyof typeof SEGMENTS;

export type SegmentEnrolment = { id: string; lead_id: string; status: string };
export type SegmentMessage = { campaign_lead_id: string | null; status: string | null };

/** The leads in a group. People who replied, asked to stop or couldn't be reached are never in one. */
export function segmentLeads(segment: Segment, enrolments: SegmentEnrolment[], messages: SegmentMessage[], clicks: { campaign_lead_id: string | null }[]): string[] {
    const clicked = new Set(clicks.map((c) => c.campaign_lead_id));
    const read = new Set<string>();
    const delivered = new Set<string>();
    const replied = new Set<string>();
    for (const m of messages) {
        if (!m.campaign_lead_id) continue;
        if (m.status === "delivered" || m.status === "read" || m.status === "replied") delivered.add(m.campaign_lead_id);
        if (m.status === "read" || m.status === "replied") read.add(m.campaign_lead_id);
        if (m.status === "replied") replied.add(m.campaign_lead_id);
    }
    const fits = (id: string) => (segment === "clicked" ? clicked.has(id) : segment === "read" ? read.has(id) && !clicked.has(id) : delivered.has(id) && !read.has(id) && !clicked.has(id));
    return [...new Set(enrolments.filter((e) => e.status === "sent" && !replied.has(e.id) && fits(e.id)).map((e) => e.lead_id))];
}
