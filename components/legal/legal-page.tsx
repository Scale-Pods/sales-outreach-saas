import Link from "next/link";
import type { ReactNode } from "react";
import { PublicShell } from "@/components/marketing/public-shell";
import { COMPANY } from "@/lib/legal/company";
import type { Block, LegalDoc } from "@/lib/legal/docs";
import { LEGAL_LINKS } from "@/lib/legal/links";

/** Turns [label](href) in a policy's text into links. */
function rich(text: string): ReactNode[] {
    return text.split(/(\[[^\]]+\]\([^)]+\))/g).map((part, i) => {
        const m = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
        if (!m) return part;
        const [, label, href] = m;
        const cls = "text-brand underline underline-offset-2 [overflow-wrap:anywhere]";
        return href.startsWith("/") ? (
            <Link key={i} href={href} className={cls}>{label}</Link>
        ) : (
            <a key={i} href={href} className={cls} {...(href.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {})}>{label}</a>
        );
    });
}

function BlockView({ block }: { block: Block }) {
    if (typeof block === "string") return <p>{rich(block)}</p>;
    if ("list" in block) {
        return (
            <ul className="list-disc space-y-1.5 pl-5">
                {block.list.map((item) => <li key={item}>{rich(item)}</li>)}
            </ul>
        );
    }
    const { head, rows } = block.table;
    return (
        <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-left text-[12.5px] leading-relaxed">
                <thead className="bg-tint/[0.04] text-fg">
                    <tr>{head.map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-line">
                    {rows.map((row, i) => (
                        <tr key={i} className="align-top">
                            {row.map((cell, j) => <td key={j} className={`px-3 py-2 ${j === 0 ? "text-fg" : ""}`}>{rich(cell)}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

const anchor = (i: number) => `section-${i + 1}`;

export function LegalPage({ doc }: { doc: LegalDoc }) {
    return (
        <PublicShell>
            <div className="mx-auto grid max-w-6xl gap-10 px-4 pb-20 pt-10 sm:px-6 lg:grid-cols-[230px_minmax(0,1fr)]">
                <aside className="order-2 lg:order-1">
                    <nav aria-label="All policies" className="space-y-0.5 text-[13px] lg:sticky lg:top-24">
                        <Link href="/legal" className="mb-2 block text-[12px] font-medium text-fg-2 hover:text-fg">Legal and privacy</Link>
                        {LEGAL_LINKS.map((l) => (
                            <Link key={l.href} href={l.href} aria-current={l.href === doc.path ? "page" : undefined} className={`block rounded-lg px-2.5 py-1.5 ${l.href === doc.path ? "bg-tint/[0.07] font-medium text-fg" : "text-fg-3 hover:text-fg"}`}>
                                {l.label}
                            </Link>
                        ))}
                    </nav>
                </aside>

                <article className="order-1 min-w-0 lg:order-2">
                    <h1 className="text-[30px] font-semibold leading-tight tracking-[-0.03em] sm:text-[38px]">{doc.title}</h1>
                    <p className="mt-2 text-[14px] text-fg-2">{doc.summary}</p>
                    <p className="mt-2 text-[12px] text-fg-3">{COMPANY.legalName} · Last updated {COMPANY.updated}</p>

                    {doc.sections.length > 3 && (
                        <ol className="glass mt-7 grid gap-x-6 gap-y-1.5 rounded-xl p-4 text-[13px] text-fg-2 sm:grid-cols-2">
                            {doc.sections.map((s, i) => (
                                <li key={s.title}><a href={`#${anchor(i)}`} className="hover:text-fg">{i + 1}. {s.title}</a></li>
                            ))}
                        </ol>
                    )}

                    <div className="mt-8 space-y-8">
                        {doc.sections.map((s, i) => (
                            <section key={s.title} id={anchor(i)} className="scroll-mt-24">
                                <h2 className="mb-3 text-[18px] font-semibold tracking-[-0.02em]">{i + 1}. {s.title}</h2>
                                <div className="space-y-3 text-[14px] leading-[1.75] text-fg-2">
                                    {s.blocks.map((b, j) => <BlockView key={j} block={b} />)}
                                </div>
                            </section>
                        ))}
                    </div>
                </article>
            </div>
        </PublicShell>
    );
}
