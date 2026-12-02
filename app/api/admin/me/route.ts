import { NextResponse } from "next/server";
import { adminStatus } from "@/lib/admin/server";

/** Whether the signed-in user is a developer admin, and which workspace they are viewing. */
export async function GET() {
    return NextResponse.json(await adminStatus());
}
