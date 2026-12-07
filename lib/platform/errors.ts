/**
 * Plain-language messages for every kind of failure, shared by the error pages and the
 * notifications (components/platform/network-guard.tsx). Keep wording short and say what to do next.
 */
export type FriendlyError = { title: string; description: string; tone: "error" | "warning" | "info" };

export function friendlyHttpError(status: number, serverMessage?: string | null): FriendlyError {
    const said = serverMessage && serverMessage.length < 200 ? serverMessage : null;
    switch (true) {
        case status === 0:
            return { title: "Can't reach ScalePods", description: "Check your internet connection. We'll keep trying in the background.", tone: "warning" };
        case status === 400 || status === 422:
            return { title: "Some details need fixing", description: said ?? "Check the highlighted fields and try again.", tone: "warning" };
        case status === 401:
            return { title: "Your session has expired", description: "Sign in again to continue. Your work is saved.", tone: "warning" };
        case status === 402:
            return { title: "Upgrade needed", description: said ?? "This feature isn't included in your current plan. See Billing to upgrade.", tone: "info" };
        case status === 403:
            return { title: "You don't have access to this", description: said ?? "Ask a workspace owner or admin for permission.", tone: "warning" };
        case status === 404:
            return { title: "Not found", description: said ?? "It may have been deleted or moved.", tone: "warning" };
        case status === 408 || status === 504:
            return { title: "That took too long", description: "The server didn't answer in time. Please try again.", tone: "warning" };
        case status === 409:
            return { title: "Already changed", description: said ?? "Someone else updated this. Refresh to see the latest version.", tone: "warning" };
        case status === 413:
            return { title: "File or request too large", description: said ?? "Try a smaller file or fewer rows at once.", tone: "warning" };
        case status === 429:
            return { title: "Slow down a little", description: "Too many requests in a short time. Wait a few seconds and try again.", tone: "warning" };
        case status === 502 || status === 503:
            return { title: "Service temporarily unavailable", description: said ?? "A service we depend on is not responding. Please try again in a minute.", tone: "error" };
        case status >= 500:
            return { title: "Something went wrong on our side", description: said ?? "The team has been notified in the logs. Please try again.", tone: "error" };
        default:
            return { title: "Request failed", description: said ?? `Unexpected response (${status}).`, tone: "error" };
    }
}
