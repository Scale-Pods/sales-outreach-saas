import { NextResponse } from "next/server";

/**
 * Any /api/* address that has no route answers JSON instead of the HTML 404 page, so the screens
 * that call it can show a proper message. Real routes always win over this catch-all.
 */
export const dynamic = "force-dynamic";

function notFound(req: Request) {
    const path = new URL(req.url).pathname;
    return NextResponse.json({ error: "This API endpoint does not exist.", code: "NOT_FOUND", path }, { status: 404 });
}

export const GET = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
