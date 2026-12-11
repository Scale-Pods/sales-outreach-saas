"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/saas/ui";
import { cn } from "@/lib/utils";

/** Page controls shown under every long list. `page` starts at 0. */
export function Pager({ page, pageSize, total, onPage, className }: { page: number; pageSize: number; total: number; onPage: (p: number) => void; className?: string }) {
    const pages = Math.max(1, Math.ceil(total / pageSize));
    if (total <= pageSize && page === 0) return null;
    const from = Math.min(total, page * pageSize + 1);
    const to = Math.min(total, (page + 1) * pageSize);
    return (
        <nav aria-label="Pages" className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-3", className)}>
            <p className="text-[12px] text-fg-3">
                {from}–{to} of {total.toLocaleString()}
            </p>
            <div className="flex items-center gap-2">
                <Button size="sm" variant="ghost" icon={ChevronLeft} disabled={page <= 0} onClick={() => onPage(page - 1)}>
                    Previous
                </Button>
                <span className="whitespace-nowrap text-[12px] text-fg-3">
                    Page {page + 1} of {pages}
                </span>
                <Button size="sm" variant="ghost" iconRight={ChevronRight} disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>
                    Next
                </Button>
            </div>
        </nav>
    );
}

/** Splits a list that is already loaded into pages. Goes back to page 1 when `resetKey` changes. */
export function usePaged<T>(items: T[], pageSize: number, resetKey: unknown = "") {
    const [page, setPage] = useState(0);
    useEffect(() => setPage(0), [resetKey]);
    // a shrinking list must never leave the user on an empty page
    const safe = Math.min(page, Math.max(0, Math.ceil(items.length / pageSize) - 1));
    return { rows: items.slice(safe * pageSize, (safe + 1) * pageSize), pager: { page: safe, pageSize, total: items.length, onPage: setPage } };
}

/**
 * Pages already-rendered rows or cards: wrap the `.map(...)` in it. Give `cols` when the rows are
 * table rows, so the page buttons get a row of their own.
 */
export function PagedItems({ children, size = 15, cols, resetKey }: { children: ReactNode[]; size?: number; cols?: number; resetKey?: unknown }) {
    const { rows, pager } = usePaged(children, size, resetKey);
    if (children.length <= size) return <>{children}</>;
    return (
        <>
            {rows}
            {cols ? (
                <tr>
                    <td colSpan={cols} className="px-4 pb-3">
                        <Pager {...pager} />
                    </td>
                </tr>
            ) : (
                <Pager {...pager} className="col-span-full" />
            )}
        </>
    );
}
