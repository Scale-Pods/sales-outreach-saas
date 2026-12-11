import { notFound, permanentRedirect } from "next/navigation";
import { LegalPage } from "@/components/legal/legal-page";
import { LEGAL_DOCS, legalDoc } from "@/lib/legal/docs";

type Props = { params: Promise<{ slug: string }> };

export const generateStaticParams = () => LEGAL_DOCS.map((d) => ({ slug: d.slug }));

export async function generateMetadata({ params }: Props) {
    const doc = legalDoc((await params).slug);
    return doc ? { title: `${doc.title} · ScalePods`, description: doc.summary } : {};
}

export default async function Page({ params }: Props) {
    const doc = legalDoc((await params).slug);
    if (!doc) notFound();
    // privacy, terms and security keep their own short addresses
    if (!doc.path.startsWith("/legal/")) permanentRedirect(doc.path);
    return <LegalPage doc={doc} />;
}
