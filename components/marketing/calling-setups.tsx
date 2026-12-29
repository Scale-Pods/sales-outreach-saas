import { Check, FileText } from "lucide-react";
import { GUIDES } from "@/lib/voice/guides";
import { STACKS, type VoiceStack } from "@/lib/voice/stack";

const SETUPS: { stack: VoiceStack; where: string; points: string[] }[] = [
    { stack: "twilio_vapi", where: "United States, United Kingdom and other countries", points: ["Buy or import Twilio numbers", "Vapi runs your AI agent", "You pay Twilio and Vapi directly"] },
    { stack: "maqsam_vapi", where: "UAE, Saudi Arabia, Qatar, Kuwait, Bahrain, Oman", points: ["We arrange your Maqsam number in your country from your trade licence and connect it to your Vapi account", "Vapi runs your AI agent", "You pay Maqsam and Vapi directly"] },
    { stack: "dialnexa", where: "India", points: ["Do KYC once on Dialnexa, then check your balance and buy your number inside ScalePods", "Dialnexa runs your AI agent", "One account, billed in rupees"] },
];

/** The phone and AI setup offered for each market (the app recommends one from the sign-up questions). */
export function CallingSetups() {
    return (
        <section id="calling" className="relative border-t border-tint/[0.06] px-4 py-20 sm:px-8 sm:py-24 lg:px-12">
            <div className="mx-auto max-w-[1720px]">
                <div className="text-center">
                    <h2 className="text-[28px] font-semibold tracking-[-0.035em] text-fg sm:text-[36px]">AI calling where your leads are</h2>
                    <p className="mx-auto mt-3 max-w-2xl text-[14px] leading-relaxed text-fg-3">
                        Tell us which country you call and we recommend the matching phone and AI setup. You can choose any of them, and every plan limit and feature works the same on all three. Read each guide to see what it costs you and whether it fits, and ask us for help at any step.
                    </p>
                </div>
                <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-3">
                    {SETUPS.map(({ stack, where, points }) => (
                        <div key={stack} className="glass flex flex-col rounded-2xl p-6">
                            <p className="text-[12px] font-medium text-fg-3">{where}</p>
                            <h3 className="mt-1 text-[20px] font-semibold tracking-[-0.025em] text-fg">{STACKS[stack].name}</h3>
                            <ul className="mt-4 flex flex-col gap-2.5">
                                {points.map((p) => (
                                    <li key={p} className="flex items-start gap-2 text-[13px] text-fg-2">
                                        <Check size={15} className="mt-0.5 shrink-0 text-success" />
                                        {p}
                                    </li>
                                ))}
                            </ul>
                            <p className="mt-4 text-[12px] leading-relaxed text-fg-3">{GUIDES[stack].pay}{GUIDES[stack].charges ? ` Maqsam charges: ${GUIDES[stack].charges!.join("; ")}.` : ""}</p>
                            <a href={GUIDES[stack].pdf} target="_blank" rel="noopener noreferrer" className="sp-btn sp-btn-secondary sp-btn-sm mt-auto w-fit" style={{ marginTop: 16 }}>
                                <FileText size={14} /> Read the guide (PDF)
                            </a>
                        </div>
                    ))}
                </div>
            </div>
        </section>
    );
}
