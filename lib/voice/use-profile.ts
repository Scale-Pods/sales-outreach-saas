"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { VoiceProfile, VoiceStack } from "@/lib/voice/stack";

/** The workspace's answers to the qualifying questions, loaded once and shared by every voice screen. */
type State = { loaded: boolean; profile: VoiceProfile | null; existing: boolean; failed: boolean };

const EMPTY: State = { loaded: false, profile: null, existing: false, failed: false };
let state: State = EMPTY;
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: State) {
    state = next;
    listeners.forEach((l) => l());
}

export function reloadProfile() {
    pending ??= fetch("/api/voice/profile")
        .then(async (r) => {
            if (!r.ok) throw new Error(String(r.status));
            const d = (await r.json()) as { profile: VoiceProfile | null; existing: boolean };
            set({ loaded: true, profile: d.profile, existing: d.existing, failed: false });
        })
        // never lock anyone out of the voice pages because this one request failed
        .catch(() => set({ loaded: true, profile: state.profile, existing: state.existing, failed: true }))
        .finally(() => (pending = null));
    return pending;
}

export const setProfile = (profile: VoiceProfile) => set({ loaded: true, profile, existing: state.existing, failed: false });

export function useVoiceProfile() {
    const s = useSyncExternalStore(
        (l) => (listeners.add(l), () => void listeners.delete(l)),
        () => state,
        () => EMPTY,
    );
    useEffect(() => {
        if (!state.loaded) void reloadProfile();
    }, []);
    const stack: VoiceStack = s.profile?.stack ?? "twilio_vapi";
    return { ...s, stack };
}
