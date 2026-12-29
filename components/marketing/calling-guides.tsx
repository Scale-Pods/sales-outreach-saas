import { Check, FileText, Minus } from "lucide-react";
import { GUIDES } from "@/lib/voice/guides";
import { STACKS, type VoiceStack } from "@/lib/voice/stack";

const ORDER: VoiceStack[] = ["twilio_vapi", "maqsam_vapi", "dialnexa"];

/** Pricing page: what each calling setup is for, who bills what, and a guide to read before choosing. */
export function CallingGuides() {
    return (
        <section id="calling-setups" className="mt-24">
            <h2 className="text-[26px] font-semibold tracking-[-0.035em] sm:text-[32px]">Choose how your AI calls</h2>
            <p className="mb-6 mt-2 max-w-3xl text-[13px] leading-relaxed text-fg-3">
                Your ScalePods plan is the same on all three setups. What differs is the phone and AI provider behind your calls, and who bills the minutes. We recommend one for your country, and you can use any of them. Read the guide for each before you choose.
            </p>
            <div className="grid gap-4 lg:grid-cols-3">
                {ORDER.map((k) => {
                    const g = GUIDES[k];
                    return (
                        <article key={k} className="glass flex flex-col rounded-2xl p-6">
                            <p className="text-[12px] font-medium text-fg-3">Recommended for {g.recommendedFor}</p>
                            <h3 className="mt-1 text-[20px] font-semibold tracking-[-0.025em] text-fg">{STACKS[k].name}</h3>
                            <p className="mt-2 text-[13px] leading-relaxed text-fg-2">{STACKS[k].why}</p>
                            <p className="mt-3 text-[12.5px] leading-relaxed text-fg-3">
                                <b className="text-fg-2">Who bills the calls: </b>
                                {g.pay}
                                {g.charges ? ` Maqsam charges: ${g.charges.join("; ")}.` : ""}
                            </p>
                            <p className="mt-4 text-[12px] font-medium text-fg-2">A good fit if</p>
                            <ul className="mt-1.5 flex flex-col gap-1.5">
                                {g.fit.map((t) => (
                                    <li key={t} className="flex items-start gap-2 text-[12.5px] text-fg-2">
                                        <Check size={14} className="mt-0.5 shrink-0 text-success" />
                                        {t}
                                    </li>
                                ))}
                            </ul>
                            <p className="mt-4 text-[12px] font-medium text-fg-2">Think twice if</p>
                            <ul className="mt-1.5 flex flex-col gap-1.5">
                                {g.think.map((t) => (
                                    <li key={t} className="flex items-start gap-2 text-[12.5px] text-fg-3">
                                        <Minus size={14} className="mt-0.5 shrink-0 text-fg-4" />
                                        {t}
                                    </li>
                                ))}
                            </ul>
                            <a href={g.pdf} target="_blank" rel="noopener noreferrer" className="sp-btn sp-btn-secondary sp-btn-sm mt-auto w-fit self-start" style={{ marginTop: 20 }}>
                                <FileText size={14} /> Read the {STACKS[k].name} guide (PDF)
                            </a>
                        </article>
                    );
                })}
            </div>
            <div className="mt-6 overflow-x-auto rounded-2xl border border-line">
                <table className="w-full min-w-[560px] border-collapse text-left text-[12.5px]">
                    <thead>
                        <tr className="bg-tint/[0.03] text-fg-3">
                            <th className="px-4 py-3 font-medium">Calls at the same time</th>
                            {["Free", "Basic", "Growth", "Enterprise"].map((p) => (
                                <th key={p} className="px-4 py-3 font-medium">
                                    {p}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-line text-fg-2">
                        <tr>
                            <td className="px-4 py-3">Dialnexa (set by your plan)</td>
                            {["4", "10", "25", "50"].map((v) => (
                                <td key={v} className="px-4 py-3 tabular-nums text-fg">
                                    {v}
                                </td>
                            ))}
                        </tr>
                        <tr>
                            <td className="px-4 py-3">Vapi + Twilio, Vapi + Maqsam</td>
                            <td className="px-4 py-3 text-fg-3" colSpan={4}>
                                Start at 4. Buy more call lines on Vapi, up to 50.
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <p className="mt-3 text-[12px] text-fg-3">
                Provider prices are set by the providers and change, so we do not quote them here. Each guide says where to read today&apos;s rate. For Maqsam, the per-minute rate table is inside the app.
            </p>
        </section>
    );
}
