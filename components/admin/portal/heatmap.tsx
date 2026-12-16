"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Callout, Select } from "@/components/saas/ui";
import { pageScroller } from "@/lib/analytics/scroller";
import { Loading, Row, Section, Table, useAdminData } from "./kit";

type Heat = {
    clicks: number;
    views: number;
    vw: number | null;
    vh: number | null;
    pageH: number | null;
    points: [number, number, number][];
    elements: { element: string; clicks: number; interactive: boolean }[];
    depth: { pct: number; reached: number }[];
};

const DEVICES = [
    { value: "desktop", label: "Desktop", vw: 1440, vh: 800 },
    { value: "tablet", label: "Tablet", vw: 820, vh: 1100 },
    { value: "mobile", label: "Mobile", vw: 390, vh: 760 },
];

/** One hue, stronger where there are more clicks. */
function draw(canvas: HTMLCanvasElement, data: Heat, width: number, height: number, scale: number, top: number) {
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext("2d");
    if (!g) return;
    g.clearRect(0, 0, width, height);
    const most = Math.max(1, ...data.points.map((p) => p[2]));
    const radius = Math.max(10, 28 * scale);
    for (const [px, py, n] of data.points) {
        const x = (px / 1000) * width;
        const y = (py - top) * scale;
        if (y < -radius || y > height + radius) continue;
        const strength = 0.25 + 0.65 * Math.sqrt(n / most);
        const spot = g.createRadialGradient(x, y, 0, x, y, radius);
        spot.addColorStop(0, `rgba(234, 67, 53, ${strength})`);
        spot.addColorStop(1, "rgba(234, 67, 53, 0)");
        g.fillStyle = spot;
        g.beginPath();
        g.arc(x, y, radius, 0, Math.PI * 2);
        g.fill();
    }
}

export function Heatmap({ query, pages }: { query: string; pages: string[] }) {
    const [path, setPath] = useState(pages[0] ?? "/");
    const [device, setDevice] = useState("desktop");
    const { data, error } = useAdminData<Heat>(`/api/admin/analytics?view=heatmap&path=${encodeURIComponent(path)}&device=${device}&${query}`);
    const box = useRef<HTMLDivElement>(null);
    const frame = useRef<HTMLIFrameElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const [width, setWidth] = useState(0);
    const spec = DEVICES.find((d) => d.value === device)!;
    const vw = data?.vw || spec.vw;
    const vh = data?.vh || spec.vh;
    const shown = Math.min(width, vw);
    const scale = shown ? shown / vw : 1;
    const preview = !path.includes(":id");

    useEffect(() => {
        const el = box.current;
        if (!el) return;
        const watch = new ResizeObserver(() => setWidth(el.clientWidth));
        watch.observe(el);
        setWidth(el.clientWidth);
        return () => watch.disconnect();
    }, []);

    const paint = useCallback(() => {
        if (!canvas.current || !data || !shown) return;
        let top = 0;
        try {
            const doc = frame.current?.contentDocument;
            if (doc?.defaultView) top = pageScroller(doc).top;
        } catch {
            /* the page refused to be framed */
        }
        draw(canvas.current, data, shown, vh * scale, scale, top);
    }, [data, shown, vh, scale]);

    useEffect(() => {
        paint();
        const timer = window.setInterval(paint, 150); // follows scrolling inside the preview
        return () => window.clearInterval(timer);
    }, [paint]);

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-[220px] flex-1 sm:max-w-md">
                    <Select aria-label="Page" value={path} onChange={(e) => setPath(e.target.value)} options={(pages.length ? pages : ["/"]).map((p) => ({ value: p, label: p }))} />
                </div>
                <div className="w-36">
                    <Select aria-label="Device" value={device} onChange={(e) => setDevice(e.target.value)} options={DEVICES.map((d) => ({ value: d.value, label: d.label }))} />
                </div>
                {data && <p className="text-[12px] text-fg-3">{data.clicks} clicks on {data.views} views</p>}
            </div>
            {path.startsWith("/dashboard") && (
                <Callout tone="blue">App pages show under the dots only while you are inside a workspace (open one and choose “Enter workspace”). Without that you see the dots on a blank page.</Callout>
            )}
            {!preview && <Callout tone="blue">This address stands for many pages, so there is no single page to show under the dots.</Callout>}
            {error && <Callout tone="amber">{error}</Callout>}
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
                <div ref={box} className="min-w-0">
                    {!data ? (
                        <Loading />
                    ) : (
                        <div className="relative mx-auto overflow-hidden rounded-xl border border-line bg-surface" style={{ width: shown || "100%", height: vh * scale }}>
                            {preview && (
                                <iframe
                                    key={`${path}-${device}`}
                                    ref={frame}
                                    title={`Preview of ${path}`}
                                    src={`${path}?sp_heatmap=1`}
                                    onLoad={paint}
                                    className="absolute left-0 top-0 border-0"
                                    style={{ width: vw, height: vh, transform: `scale(${scale})`, transformOrigin: "top left" }}
                                />
                            )}
                            <canvas ref={canvas} className="pointer-events-none absolute left-0 top-0" />
                        </div>
                    )}
                </div>
                {data && (
                    <div className="space-y-4">
                        <Section title="Most clicked on this page">
                            <Table head={["What", "Clicks"]} min={300} pageSize={15} empty="No clicks in this period.">
                                {data.elements.map((e) => (
                                    <Row key={e.element} cells={[`${e.element}${e.interactive ? "" : " (does nothing)"}`, e.clicks]} />
                                ))}
                            </Table>
                        </Section>
                        <Section title="How far people scroll">
                            <div className="glass space-y-1.5 rounded-2xl p-4">
                                {(data.depth ?? []).map((d) => {
                                    const total = data.depth[0]?.reached || 0;
                                    const share = total ? Math.round((d.reached / total) * 100) : 0;
                                    return (
                                        <div key={d.pct} className="flex items-center gap-2 text-[11.5px] tabular-nums text-fg-3" title={`${d.reached} visits reached ${d.pct}%`}>
                                            <span className="w-9">{d.pct}%</span>
                                            <span className="h-2 flex-1">
                                                <span className="block h-2 rounded-r bg-brand" style={{ width: `${share}%` }} />
                                            </span>
                                            <span className="w-9 text-right">{share}%</span>
                                        </div>
                                    );
                                })}
                            </div>
                        </Section>
                    </div>
                )}
            </div>
        </div>
    );
}
