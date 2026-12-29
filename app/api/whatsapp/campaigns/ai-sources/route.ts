import { handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { aiSources } from "@/lib/whatsapp/campaign-ai";

/** GET → the knowledge a campaign's AI lines can use: the WhatsApp knowledge base and the workspace's reply agents. */
export const dynamic = "force-dynamic";

export const GET = handle(async () => aiSources((await requireWhatsAppAccess()).workspaceId));
