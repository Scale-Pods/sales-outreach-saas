/* eslint-disable @next/next/no-img-element */

/**
 * ScalePods brand assets.
 *
 * `Logo` renders the official wordmark from /public/scalepods-logo.avif.
 * That file is a 512×512 transparent square with the white wordmark in a
 * band at x 23–481, y 201–277, so we crop to exactly that band.
 *
 * `LogoMark` is the compact "S" tile (/public/scalepods-mark.png) for spots
 * too small for the wordmark (collapsed sidebar, loaders, favicons).
 */

const SRC = 512;
const BAND = { x: 23, y: 201, w: 458, h: 76 };

export function Wordmark({ height = 24, className }: { height?: number; className?: string }) {
    const scale = height / BAND.h;
    const width = Math.round(BAND.w * scale);
    return (
        <span className={className} style={{ position: "relative", display: "block", width, height, overflow: "hidden", flexShrink: 0 }}>
            <img
                src="/scalepods-logo.avif"
                alt="ScalePods"
                draggable={false}
                className="sp-wordmark"
                style={{
                    position: "absolute",
                    left: -BAND.x * scale,
                    top: -BAND.y * scale,
                    width: SRC * scale,
                    height: SRC * scale,
                    maxWidth: "none",
                    userSelect: "none",
                }}
            />
        </span>
    );
}

export function LogoMark({ size = 32, className }: { size?: number; className?: string }) {
    return (
        <img
            src="/scalepods-mark.png"
            alt="ScalePods"
            width={size}
            height={size}
            draggable={false}
            className={className}
            style={{ width: size, height: size, flexShrink: 0, display: "block", borderRadius: Math.round(size * 0.22) }}
        />
    );
}

/** Official wordmark, with the "Sales OS" product line underneath unless `compact`. */
export function Logo({ size = 32, compact = false, className }: { size?: number; compact?: boolean; className?: string }) {
    const h = Math.round(size * 0.7);
    return (
        <span className={`inline-flex flex-col items-start justify-center ${className ?? ""}`} style={{ gap: Math.max(3, Math.round(size * 0.12)) }}>
            <Wordmark height={h} />
            {!compact && (
                <span
                    className="font-semibold uppercase leading-none"
                    style={{ fontSize: Math.max(9, Math.round(size * 0.27)), letterSpacing: "0.22em", color: "rgb(var(--fg-3))" }}
                >
                    Sales OS
                </span>
            )}
        </span>
    );
}
