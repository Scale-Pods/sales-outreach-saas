import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { jwtVerify } from 'jose';
import { getJwtSecretKey } from '@/lib/auth/jwt-secret';
import { sessionAllowed } from '@/lib/auth/sessions';


export async function GET() {
    try {
        const token = (await cookies()).get('auth_token')?.value;

        if (!token) {
            return NextResponse.json({ authenticated: false }, { status: 401 });
        }

        const { payload } = await jwtVerify(token, getJwtSecretKey());
        if (!(await sessionAllowed(payload))) return NextResponse.json({ authenticated: false }, { status: 401 });
        return NextResponse.json({ authenticated: true, email: payload.email ?? null });
    } catch (error) {
        return NextResponse.json({ authenticated: false }, { status: 401 });
    }
}
