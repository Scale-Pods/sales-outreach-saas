/** Three bouncing dots while a test reply is being written, as a chat app shows someone typing. */
export function TypingDots({ label, className = "" }: { label: string; className?: string }) {
    return (
        <p role="status" className={`flex w-fit items-center gap-1 rounded-lg px-3 py-2.5 ${className}`}>
            <span className="sr-only">{label}</span>
            {[0, 150, 300].map((delay) => (
                <span key={delay} aria-hidden className="size-1.5 rounded-full bg-fg-3 motion-safe:animate-bounce" style={{ animationDelay: `${delay}ms` }} />
            ))}
        </p>
    );
}
