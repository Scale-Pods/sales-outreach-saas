import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { jwtVerify } from "jose";
import { createHmac, timingSafeEqual } from "crypto";

const jwtSecret = new TextEncoder().encode(process.env.JWT_SECRET || "your-fallback-secret-change-this");

/**
 * Verifies the Razorpay checkout signature — HMAC-SHA256(order_id|payment_id, key_secret) —
 * then reads the plan from the order's server-set notes (never from the client).
 * Persisting the plan against the workspace goes here once a database is wired.
 */
export async function POST(req: Request) {
    const token = (await cookies()).get("auth_token")?.value;
    if (!token) return NextResponse.json({ ok: false, error: "Not signed in" }, { status: 401 });
    try {
        await jwtVerify(token, jwtSecret);
    } catch {
        return NextResponse.json({ ok: false, error: "Session expired" }, { status: 401 });
    }

    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) return NextResponse.json({ ok: false, error: "Razorpay is not configured" }, { status: 503 });

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = await req.json().catch(() => ({}));
    if (typeof razorpay_order_id !== "string" || typeof razorpay_payment_id !== "string" || typeof razorpay_signature !== "string") {
        return NextResponse.json({ ok: false, error: "Missing payment fields" }, { status: 400 });
    }

    const expected = createHmac("sha256", keySecret).update(`${razorpay_order_id}|${razorpay_payment_id}`).digest("hex");
    const a = Buffer.from(expected);
    const b = Buffer.from(razorpay_signature);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
        return NextResponse.json({ ok: false, error: "Signature mismatch" }, { status: 400 });
    }

    const orderRes = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(razorpay_order_id)}`, {
        headers: { Authorization: "Basic " + Buffer.from(`${keyId}:${keySecret}`).toString("base64") },
    });
    const order = await orderRes.json().catch(() => ({}));
    if (!orderRes.ok) return NextResponse.json({ ok: false, error: "Could not load order" }, { status: 502 });

    return NextResponse.json({
        ok: true,
        paymentId: razorpay_payment_id,
        orderId: razorpay_order_id,
        plan: order?.notes?.plan,
        cycle: order?.notes?.cycle,
        amount: order?.amount,
    });
}
