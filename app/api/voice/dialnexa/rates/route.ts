import { handle, requireRealWorkspace } from "@/lib/platform/api";
import { getDialnexaRates } from "@/lib/voice/dialnexa/rates";

/** What Dialnexa charges (number rent and a minute of calling, in rupees), as set by the ScalePods team. */
export const GET = handle(async () => {
    await requireRealWorkspace();
    return { rates: await getDialnexaRates() };
});
