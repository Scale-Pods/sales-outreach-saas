/**
 * ScalePods' own voice accounts, previously hardcoded on the Credentials page.
 * Kept for reference / seeding the internal workspace. Not shown to SaaS tenants.
 */
export const LEGACY_VAPI_ACCOUNTS = [
    {
        label: "Sales OS · Commercial",
        vapiLabel: "scalepods-commercial",
        email: "rizwan@scalepods.co",
        endpointUrl: "sip:scalepods_support_2026@sip.vapi.ai",
        assistantSelectorUrl: "https://vapi-maqsam-bridge-scalepods-2-588249993033.europe-west3.run.app/assistant-selector",
        assistantId: "ec46b36b-6eba-45d0-bfdc-5eb1c39f75da",
        phone: "+97440197787",
    },
    {
        label: "Sales OS · Residential",
        vapiLabel: "scalepods residential",
        email: "sales@scalepods.co",
        endpointUrl: "sip:scalepods_support_2026_second@sip.vapi.ai",
        assistantSelectorUrl: "https://vapi-maqsam-bridge-scalepods-1-588249993033.europe-west3.run.app/assistant-selector",
        assistantId: "8bb8b584-1307-4e97-996c-360cfc40c892",
        phone: "+97440196942",
    },
    {
        label: "Sales OS · Business",
        vapiLabel: "scalepods business",
        email: "info@scalepods.co",
        endpointUrl: "sip:scalepods_support_2026_third@sip.vapi.ai",
        assistantSelectorUrl: "https://vapi-maqsam-bridge-scalepods-3-588249993033.europe-west3.run.app/assistant-selector",
        assistantId: "79a32791-27b0-46d2-91ed-bc0fecc46eae",
        phone: "+97440197754",
    },
];

export const LEGACY_WHATSAPP_NUMBER = "+97430020275";
