import { WhatsAppWorkspaceInspector } from "@/components/whatsapp/admin/WhatsAppWorkspaceInspector";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    return <WhatsAppWorkspaceInspector workspaceId={id} />;
}
