/**
 * Turns what a lead says into a better knowledge-base search. The database search is word based
 * ("clients" finds "client"), so a question phrased differently from the page ("who are your clients?" vs
 * "Trusted by…") would miss. Common sales questions get a few extra words that mean the same thing.
 * Used by the live call tool and by the "Test it" box, so the test shows exactly what a call gets.
 */
const GROUPS: [RegExp, string][] = [
    [/\b(clients?|customers?|brands?|companies|who (do|are) (you|your)|worked with|trusted by|references?)\b/i, "clients customers brands testimonials case studies trusted partners"],
    [/\b(price|prices|pricing|cost|costs|how much|fee|fees|charge|rates?|plans?|packages?|subscription)\b/i, "pricing price cost plans packages fee"],
    [/\b(refund|cancel|cancellation|money back|guarantee|warranty|return)\b/i, "refund cancellation guarantee warranty policy"],
    [/\b(where|location|located|address|office|offices|country|countries|cities|city|serve|areas?)\b/i, "location address office countries cities areas served"],
    [/\b(contact|call you|reach|phone|email|speak to|talk to|support|help)\b/i, "contact phone email support"],
    [/\b(how long|timeline|time frame|duration|delivery|turnaround|when)\b/i, "timeline duration delivery turnaround days weeks"],
    [/\b(what do you (do|offer|sell)|services?|products?|solutions?|offer|features?)\b/i, "services products solutions offer features"],
    [/\b(integrat\w*|connect|crm|hubspot|salesforce|api|works? with)\b/i, "integrations integrate crm api connect"],
    [/\b(demo|trial|free|sample|pilot|test)\b/i, "demo trial free pilot"],
    [/\b(secure|security|privacy|gdpr|data|compliance|safe)\b/i, "security privacy gdpr data compliance"],
    [/\b(about|company|who are you|team|founded|story|mission)\b/i, "about company team mission founded"],
];

export function expandQuery(q: string): string {
    const text = String(q || "").slice(0, 500);
    const extra = new Set<string>();
    for (const [re, words] of GROUPS) if (re.test(text)) words.split(" ").forEach((w) => extra.add(w));
    const have = new Set(text.toLowerCase().split(/\W+/));
    const add = [...extra].filter((w) => !have.has(w));
    return add.length ? `${text} ${add.join(" ")}`.slice(0, 600) : text;
}
