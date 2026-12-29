/* eslint-disable @next/next/no-img-element */
/**
 * Marks an action or panel that the AI does: the app's own mark, the same one the assistant's
 * button shows. Works where an icon goes, and takes size classes like one.
 */
export function AiMark({ className = "", size }: { className?: string; size?: number }) {
    const px = size ?? 14;
    return (
        <img
            src="/scalepods-mark.png"
            alt=""
            aria-hidden="true"
            width={px}
            height={px}
            draggable={false}
            className={`inline-block shrink-0 rounded-[22%] object-cover ${className}`}
        />
    );
}
