/**
 * A small two-colour mark for each campaign, so a list is easier to scan. The colours look random
 * but come from the campaign's id, so a campaign keeps the same pair everywhere and after every
 * reload.
 */

function hash(seed: string): number {
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
    // stir once more so ids that differ by one character don't get neighbouring colours
    h = Math.imul(h ^ (h >>> 15), 2246822519);
    return (h ^ (h >>> 13)) >>> 0;
}

/** Two hues at least 50° apart (so the pair reads as two colours) and the direction they blend in. */
export function campaignLook(seed: string) {
    const h = hash(seed);
    const from = h % 360;
    const to = (from + 50 + ((h >>> 9) % 111)) % 360; // 50°–160° further round the wheel
    const angle = [120, 135, 150, 200, 225, 315][(h >>> 19) % 6];
    return { from: `hsl(${from} 82% 60%)`, to: `hsl(${to} 78% 50%)`, angle };
}

export function CampaignIcon({ seed, size = 36, className = "" }: { seed: string; size?: number; className?: string }) {
    const { from, to, angle } = campaignLook(seed);
    return (
        <span
            aria-hidden="true"
            className={`inline-block shrink-0 rounded-[10px] ${className}`}
            style={{ width: size, height: size, background: `linear-gradient(${angle}deg, ${from}, ${to})`, boxShadow: "inset 0 0 0 1px rgb(255 255 255 / 0.14)" }}
        />
    );
}
