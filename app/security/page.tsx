import { LegalPage } from "@/components/legal/legal-page";
import { legalDoc } from "@/lib/legal/docs";

export const metadata = { title: "Data Security · ScalePods" };

export default function Page() {
    return <LegalPage doc={legalDoc("security")!} />;
}
