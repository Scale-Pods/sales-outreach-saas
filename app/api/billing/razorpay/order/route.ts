import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { jwtVerify } from "jose";
import { PLANS, planPrice } from "@/lib/saas/plans";
import type { Cycle, PlanId } from "@/lib/saas/plans";

const secret = new TextEncoder().encode(process.env.JWT_SECRET || "your-fallback-secret-change-this");

/**
 * Creates a Razorpay order for a plan upgrade. The amount is always computed
 * on the server from the plan catalogue — never trusted from the client.
 * Needs RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in the environment.
 */
export async function POST(req: Request) {
    const token = (await cookies()).get("auth_token")?.value;
    if (!token) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
    let email: string | undefined;
    try {
        const { payload } = await jwtVerify(token, secret);
        email = typeof payload.email === "string" ? payload.email : undefined;
    } catch {
        return NextResponse.json({ error: "Session expired" }, { status: 401 });
    }

    const { planId, cycle } = (await req.json().catch(() => ({}))) as { planId?: PlanId; cycle?: Cycle };
    const plan = PLANS.find((p) => p.id === planId);
    if (!plan || (cycle !== "monthly" && cycle !== "yearly")) return NextResponse.json({ error: "Invalid plan" }, { status: 400 });

    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) {
        return NextResponse.json({ error: "Razorpay is not configured", configured: false }, { status: 503 });
    }

    const amount = planPrice(plan, cycle) * 100; // paise
    const res = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: "Basic " + Buffer.from(`${keyId}:${keySecret}`).toString("base64"),
        },
        body: JSON.stringify({
            amount,
            currency: "INR",
            receipt: `sp_${plan.id}_${Date.now()}`.slice(0, 40),
            notes: { plan: plan.id, cycle, email: email ?? "" },
        }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return NextResponse.json({ error: data?.error?.description ?? "Could not create order" }, { status: 502 });

    return NextResponse.json({
        configured: true,
        keyId,
        orderId: data.id,
        amount,
        currency: "INR",
        plan: { id: plan.id, name: plan.name },
        cycle,
        email,
    });
}

/** Lets the billing page know whether live checkout is available. */
export async function GET() {
    return NextResponse.json({ configured: !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) });
}
