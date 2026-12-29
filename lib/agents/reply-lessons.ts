/**
 * A correction made in the test chat ("answer this way next time"), written as one plain line in the
 * agent's own instructions box. The team can read, edit or delete it there, and real chats follow it
 * because they read the same box.
 */
export type Lesson = { /** what the customer had written */ asked: string; /** the reply as the team rewrote it */ answer?: string; /** what to do differently */ note?: string };

export const LESSON_HEADING = "Corrections from testing (follow these):";

/** One line, without the double brackets the instructions box fills in. */
const tidy = (text: string | undefined, max: number) =>
    String(text ?? "")
        .replace(/\{\{|\}\}/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max)
        .trim();

export function lessonLine(lesson: Lesson): string {
    const asked = tidy(lesson.asked, 160);
    const answer = tidy(lesson.answer, 600);
    const note = tidy(lesson.note, 300);
    if (!answer && !note) return "";
    const when = `- When a customer writes "${asked}"`;
    if (!answer) return `${when}: ${note}`;
    return `${when}, answer like this: "${answer}"${note ? ` Also: ${note}` : ""}`;
}

/**
 * The instructions with this line added. A newer correction for the same message replaces the older
 * one. null when it would not fit: text past the limit never reaches the AI, so it is not added at all.
 */
export function addLesson(instructions: string | null | undefined, line: string, maxChars: number): string | null {
    if (!line) return null;
    const about = line.match(/^- When a customer writes ".*?"(?=[:,])/)?.[0] ?? line;
    const kept = String(instructions ?? "")
        .split("\n")
        .filter((l) => !(l.startsWith(`${about}:`) || l.startsWith(`${about},`)))
        .join("\n")
        .trimEnd();
    const headed = kept.includes(LESSON_HEADING) ? `${kept}\n${line}` : `${kept}${kept ? "\n\n" : ""}${LESSON_HEADING}\n${line}`;
    return headed.length > maxChars ? null : headed;
}
