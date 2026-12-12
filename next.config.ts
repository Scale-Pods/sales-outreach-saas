import type { NextConfig } from "next";

function resolveStaticAppOrigin(): string {
    const normalize = (raw: string | undefined): string => {
        const t = (raw || "").trim().replace(/\/+$/, "");
        if (!t) return "";
        return /^https?:\/\//i.test(t) ? t : `https://${t}`;
    };
    const isVercelDefault = (url: string): boolean => {
        try {
            return new URL(url).hostname.toLowerCase().endsWith(".vercel.app");
        } catch {
            return false;
        }
    };

    const candidates = [
        normalize(process.env.APP_PUBLIC_URL),
        normalize(process.env.NEXT_PUBLIC_APP_URL),
        process.env.VERCEL_ENV === "production"
            ? normalize(process.env.VERCEL_PROJECT_PRODUCTION_URL)
            : "",
    ].filter(Boolean);

    const custom = candidates.find((u) => !isVercelDefault(u));
    return custom || candidates[0] || "https://sales.scalepods.tech";
}

const APP_ORIGIN = resolveStaticAppOrigin();

const nextConfig: NextConfig = {
    poweredByHeader: false,
    productionBrowserSourceMaps: false,
    reactStrictMode: true,
    // The email channel's browser Supabase client (lib/email/supabase/client.ts) reads these at build time.
    // Same project as SUPABASE_URL; the publishable key is safe in the browser (row-level security).
    env: {
        NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || "",
    },
    // email channel: SMTP / IMAP clients run on the server only
    serverExternalPackages: ["nodemailer", "imapflow", "pg"],
    outputFileTracingExcludes: {
        "*": ["scripts/**"],
    },
    images: {
        remotePatterns: [
            {
                protocol: 'https',
                hostname: 'user-images.githubusercontent.com',
            }
        ],
    },
    async headers() {
        const securityHeaders = [
            { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
            { key: "X-Frame-Options", value: "DENY" },
            { key: "X-Content-Type-Options", value: "nosniff" },
            { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
            { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
            { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
            {
                key: "Permissions-Policy",
                value: 'camera=(), microphone=(self), geolocation=(), payment=(self "https://checkout.razorpay.com")',
            },
            { key: "Access-Control-Allow-Origin", value: APP_ORIGIN },
            { key: "Vary", value: "Origin" },
        ];
        return [
            {
                source: "/(.*)",
                headers: securityHeaders,
            },
            {
                source: "/_next/:path*",
                headers: [
                    { key: "Access-Control-Allow-Origin", value: APP_ORIGIN },
                    { key: "Vary", value: "Origin" },
                ],
            },
            {
                source: "/api/(.*)",
                headers: [
                    ...securityHeaders,
                    { key: "Cache-Control", value: "private, no-cache, no-store, max-age=0, must-revalidate" },
                ],
            },
        ];
    },
};

export default nextConfig;
