// built per request: each page load carries its own script code (proxy.ts)
export const dynamic = "force-dynamic";

export default function VerifyLayout({ children }: { children: React.ReactNode }) {
    return children;
}
