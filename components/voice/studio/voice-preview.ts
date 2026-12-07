"use client";

import type { Voice } from "@/lib/voice/agents/templates";

/** Speaks a line with the browser's speech engine so users can hear the agent's opener. */
export function speak(text: string, voice: Voice | undefined, rate = 1, onEnd?: () => void) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        onEnd?.();
        return false;
    }
    const synth = window.speechSynthesis;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/\{\{first_name\}\}/g, "Alex").replace(/\{\{company\}\}/g, "ScalePods").replace(/\{\{[^}]+\}\}/g, ""));
    u.rate = rate;
    u.pitch = voice?.gender === "male" ? 0.85 : 1.1;
    const all = synth.getVoices();
    const lang = voice?.lang ?? "en-US";
    const pick =
        all.find((v) => v.lang === lang && (voice?.gender === "male" ? /male|david|guy|ravi|daniel/i.test(v.name) : /female|zira|aria|samantha|heera|jenny/i.test(v.name))) ??
        all.find((v) => v.lang === lang) ??
        all.find((v) => v.lang.startsWith(lang.slice(0, 2)));
    if (pick) u.voice = pick;
    u.onend = () => onEnd?.();
    u.onerror = () => onEnd?.();
    synth.speak(u);
    return true;
}

export function stopSpeaking() {
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
}
