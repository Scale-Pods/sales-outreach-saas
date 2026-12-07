import type { NextConfig } from "next";

const nextConfig: NextConfig = {
    poweredByHeader: false,
    // The email channel's browser Supabase client (lib/email/supabase/client.ts) reads these at build time.
    // Same project as SUPABASE_URL; the publishable key is safe in the browser (row-level security).
    env: {
        NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || "",
    },
    // email channel: SMTP / IMAP clients run on the server only
    serverExternalPackages: ["nodemailer", "imapflow"],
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
};

export default nextConfig;
