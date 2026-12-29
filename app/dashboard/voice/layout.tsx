import { VoiceQualification } from "@/components/voice/onboarding/qualify-dialog";

export default function Layout({ children }: { children: React.ReactNode }) {
    return (
        <>
            <VoiceQualification />
            {children}
        </>
    );
}
