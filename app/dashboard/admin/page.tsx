import { redirect } from "next/navigation";

/** The developer console moved to its own portal at /admin (old e-mail links use ?support=<ticket id>). */
export default async function OldAdminPage({ searchParams }: { searchParams: Promise<{ support?: string }> }) {
    const { support } = await searchParams;
    redirect(support ? `/admin/support?ticket=${encodeURIComponent(support)}` : "/admin");
}
