/**
 * A small picture for each campaign, so a list is easier to scan. It looks random but comes from the
 * campaign's id, so a campaign keeps the same one everywhere and after every reload.
 */
import {
    Anchor, Compass, Feather, Flame, Gem, Gift, Globe, Leaf, Lightbulb, Megaphone, Mountain, Rocket, Send, Star, Target, Zap,
} from "lucide-react";

const ICONS = [Rocket, Target, Megaphone, Zap, Flame, Leaf, Star, Compass, Lightbulb, Gem, Gift, Globe, Anchor, Feather, Mountain, Send];
// mid-tone colours that read on both the light and the dark theme
const COLORS = ["#3B82F6", "#8B5CF6", "#EC4899", "#F43F5E", "#F97316", "#D97706", "#10B981", "#0891B2"];

function hash(seed: string): number {
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
    // stir once more so ids that differ by one character don't get neighbouring pictures
    h = Math.imul(h ^ (h >>> 15), 2246822519);
    return (h ^ (h >>> 13)) >>> 0;
}

export function campaignLook(seed: string) {
    const h = hash(seed);
    return { Icon: ICONS[h % ICONS.length], color: COLORS[(h >>> 8) % COLORS.length] };
}

export function CampaignIcon({ seed, size = 36, className = "" }: { seed: string; size?: number; className?: string }) {
    const { Icon, color } = campaignLook(seed);
    return (
        <span
            aria-hidden="true"
            className={`inline-flex shrink-0 items-center justify-center rounded-[10px] ${className}`}
            style={{ width: size, height: size, color, background: `${color}1f`, boxShadow: `inset 0 0 0 1px ${color}33` }}
        >
            <Icon size={Math.round(size * 0.5)} strokeWidth={2} />
        </span>
    );
}
