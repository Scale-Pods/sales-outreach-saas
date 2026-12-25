/**
 * Repeats a refresh every `everyMs`, but only while the browser tab is on screen. A tab left open in the
 * background asks for nothing; when the user comes back and a refresh is overdue, it runs right away.
 * The first load is the caller's. Returns the function that stops it.
 */
export function pollWhileVisible(refresh: () => unknown, everyMs: number): () => void {
    let last = Date.now();
    const run = () => {
        last = Date.now();
        refresh();
    };
    const timer = setInterval(() => {
        if (document.visibilityState === "visible") run();
    }, everyMs);
    const onVisible = () => {
        if (document.visibilityState === "visible" && Date.now() - last >= everyMs) run();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
        clearInterval(timer);
        document.removeEventListener("visibilitychange", onVisible);
    };
}
