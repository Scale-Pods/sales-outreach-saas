// built per request: the sign-in form is here, and each page load carries its own script code (proxy.ts)
export const dynamic = "force-dynamic";

export default function HomeLayout({ children }: { children: React.ReactNode }) {
    return children;
}
