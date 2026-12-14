"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight, ListChecks } from "lucide-react";

/** How to do each step of the agent builder, in the order of WIZARD_STEPS. */
const GUIDE: string[][] = [
    [
        "Give the agent a name only you will see, for example “Solar lead qualifier”.",
        "Say in one or two sentences what it does: who it calls, why, and what a good call ends with.",
        "Enter the name it introduces itself with and your company name.",
        "Choose the direction and language, then write the first sentence it says. Keep it short and end with a question.",
    ],
    [
        "Pick the language your leads speak first, then listen to a few voices.",
        "Choose the one that sounds right for your customers. You can change it at any time.",
    ],
    [
        "Add knowledge first: your website, common questions, a document or pasted text. Wait until it shows ready.",
        "Then write the script (system prompt). Use these headings: Goal, Conversation flow, Questions to ask, Objections, Closing, Rules.",
        "A starter script is already filled in. Change it to fit your business; {{first_name}} is replaced with each lead's name.",
        "Rules worth keeping: one or two sentences per reply, one question at a time, never invent prices.",
    ],
    [
        "The defaults work for most calls, so you can continue without changing anything.",
        "If the agent talks over people, lower the interruption setting. If calls run too long, lower the maximum length.",
        "Turn on “Offer a booking link” if the goal is an appointment.",
    ],
    ["Pick the number the agent calls from. No number listed? Connect one in Setup, then press Refresh."],
    [
        "Pick the ready-made set closest to your business. It decides how each call is labelled afterwards.",
        "Open “See details” to check the lead stages before you use it.",
    ],
    [
        "Fix anything marked with a red cross, then press “Deploy to Vapi”.",
        "Type your own number and press “Call me”. Listen, adjust the script, and update until you are happy.",
    ],
];

export function StepGuide({ step, fromScratch }: { step: number; fromScratch: boolean }) {
    const [open, setOpen] = useState(fromScratch);
    const Icon = open ? ChevronDown : ChevronRight;
    return (
        <div className="glass-inset rounded-xl px-3.5 py-2.5">
            <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 text-left text-[12.5px] font-semibold text-fg">
                <ListChecks size={14} className="shrink-0 text-violet2" />
                <span className="flex-1">How to do this step</span>
                <Icon size={14} className="shrink-0 text-fg-3" />
            </button>
            {open && (
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-[12.5px] leading-relaxed text-fg-2">
                    {GUIDE[step]?.map((line) => <li key={line}>{line}</li>)}
                </ol>
            )}
        </div>
    );
}
