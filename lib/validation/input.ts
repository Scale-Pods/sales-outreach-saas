/** Server side of lib/validation/limits.ts: turns a problem into the reply each kind of route sends. */
import { NextResponse } from 'next/server';
import { HttpError } from '@/lib/platform/api';
import { inputProblem, type InputRules } from './limits';

export function invalidInput(message: string): NextResponse {
    return NextResponse.json({ success: false, ok: false, code: 'INVALID_INPUT', error: message }, { status: 400 });
}

/** For routes that build their own replies: `const bad = inputError(body); if (bad) return bad;` */
export function inputError(body: unknown, rules?: InputRules): NextResponse | null {
    const problem = inputProblem(body, rules);
    return problem ? invalidInput(problem) : null;
}

/** For routes wrapped in handle(): throws the 400 itself. */
export function assertInput(body: unknown, rules?: InputRules): void {
    const problem = inputProblem(body, rules);
    if (problem) throw new HttpError(400, problem);
}

/** `req.json()` with the checks applied, for routes wrapped in handle(). */
export async function readInput<T = any>(req: Request, fallback: unknown = null, rules?: InputRules): Promise<T> {
    let body: unknown;
    try {
        body = await req.json();
    } catch {
        body = fallback;
    }
    assertInput(body, rules);
    return body as T;
}
