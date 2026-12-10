'use client';

import { useState, useEffect, useActionState } from 'react';
import { Logo, LogoMark } from "@/components/brand/logo";
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { Lock, ArrowRight, Loader2, CheckCircle2, XCircle, Eye, EyeOff } from 'lucide-react';
import { resetPassword } from '@/app/actions/auth';

export default function ResetPasswordPage() {
    const [accessToken, setAccessToken] = useState<string | null>(null);
    const [hashError, setHashError] = useState<string | null>(null);
    const [checking, setChecking] = useState(true);
    const [showPassword, setShowPassword] = useState(false);
    const [showConfirm, setShowConfirm] = useState(false);
    const router = useRouter();

    const [state, action, isPending] = useActionState(resetPassword, null as any);

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const token = params.get('token');
        if (token) {
            setAccessToken(token);
            setChecking(false);
            window.history.replaceState(null, '', window.location.pathname);
        } else {
            setHashError('Invalid or expired reset link. Please request a new one.');
            setChecking(false);
        }
    }, []);

    useEffect(() => {
        if (state?.success) {
            const t = setTimeout(() => router.push('/'), 3000);
            return () => clearTimeout(t);
        }
    }, [state, router]);

    return (
        <div
            className="min-h-screen flex items-center justify-center p-6"
            style={{ background: 'rgb(var(--canvas))' }}
        >

            <div className="relative w-full max-w-[420px]">
                {/* Card */}
                <div
                    className="relative rounded-3xl overflow-hidden"
                    style={{
                        background: 'rgb(var(--surface))',
                        backdropFilter: 'blur(40px)',
                        WebkitBackdropFilter: 'blur(40px)',
                        border: '1px solid rgb(var(--tint) / 0.08)',
                        boxShadow: 'var(--shadow-lg)',
                    }}
                >

                    <div className="p-8 pt-9 space-y-7">
                        {/* ScalePods wordmark on a tile */}
                        <div className="flex justify-center">
                            <Logo size={44} />
                        </div>

                        {/* ── Verifying link ── */}
                        {checking && !hashError && (
                            <div className="flex flex-col items-center gap-3 py-10">
                                <Loader2 className="h-7 w-7 animate-spin" style={{ color: 'rgb(var(--fg-3))' }} />
                                <p className="text-sm" style={{ color: 'rgb(var(--fg-2))' }}>Verifying your reset link&hellip;</p>
                            </div>
                        )}

                        {/* ── Invalid link state ── */}
                        {!checking && hashError && (
                            <div className="space-y-6 text-center py-2">
                                <div className="flex justify-center">
                                    <div className="h-16 w-16 rounded-full flex items-center justify-center"
                                        style={{ background: 'rgba(255,69,58,0.12)', border: '1px solid rgba(255,69,58,0.2)' }}>
                                        <XCircle className="h-8 w-8" style={{ color: '#FF453A' }} />
                                    </div>
                                </div>
                                <div className="space-y-1.5">
                                    <h1 className="text-[22px] font-semibold leading-tight" style={{ color: 'rgb(var(--tint) / 0.92)', letterSpacing: '-0.022em' }}>
                                        Link Invalid
                                    </h1>
                                    <p className="text-sm" style={{ color: 'rgb(var(--fg-2))' }}>{hashError}</p>
                                </div>
                                <button
                                    onClick={() => router.push('/')}
                                    className="w-full h-11 rounded-xl flex items-center justify-center gap-2 font-semibold text-sm transition-opacity hover:opacity-90"
                                    style={{ background: '#0066FF', color: '#fff' }}
                                >
                                    Back to Login
                                    <ArrowRight className="h-4 w-4" />
                                </button>
                            </div>
                        )}

                        {/* ── Success state ── */}
                        {!checking && !hashError && state?.success && (
                            <div className="space-y-6 text-center py-2">
                                <div className="flex justify-center">
                                    <div className="h-16 w-16 rounded-full flex items-center justify-center"
                                        style={{ background: 'rgba(0,196,140,0.12)', border: '1px solid rgba(0,196,140,0.2)' }}>
                                        <CheckCircle2 className="h-8 w-8" style={{ color: '#00C48C' }} />
                                    </div>
                                </div>
                                <div className="space-y-1.5">
                                    <h1 className="text-[22px] font-semibold leading-tight" style={{ color: 'rgb(var(--tint) / 0.92)', letterSpacing: '-0.022em' }}>
                                        Password Updated
                                    </h1>
                                    <p className="text-sm" style={{ color: 'rgb(var(--fg-2))' }}>{state.message}</p>
                                </div>
                                <div className="flex items-center justify-center gap-2 text-xs" style={{ color: 'rgb(var(--fg-3))' }}>
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                    Redirecting to login&hellip;
                                </div>
                            </div>
                        )}

                        {/* ── Form state ── */}
                        {!checking && !hashError && !state?.success && (
                            <div className="space-y-6">
                                <div className="space-y-1.5 text-center">
                                    <h1 className="text-[22px] font-semibold leading-tight" style={{ color: 'rgb(var(--tint) / 0.92)', letterSpacing: '-0.02em' }}>
                                        Set New Password
                                    </h1>
                                    <p className="text-[13px]" style={{ color: 'rgb(var(--fg-3))' }}>
                                        Choose a strong password for your account
                                    </p>
                                </div>

                                {state?.error && (
                                    <div
                                        className="px-4 py-3 rounded-xl text-xs font-semibold text-center"
                                        style={{
                                            background: 'rgba(255,69,58,0.10)',
                                            border: '1px solid rgba(255,69,58,0.20)',
                                            color: '#FF453A',
                                        }}
                                    >
                                        {state.error}
                                    </div>
                                )}

                                <form action={action} className="space-y-4">
                                    <input type="hidden" name="token" value={accessToken ?? ''} />

                                    {/* New Password */}
                                    <div className="space-y-2">
                                        <label
                                            htmlFor="password"
                                            className="block text-xs font-medium "
                                            style={{ color: 'rgb(var(--fg-3))', letterSpacing: '0.06em' }}
                                        >
                                            New Password
                                        </label>
                                        <div className="relative">
                                            <Lock
                                                className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 pointer-events-none"
                                                style={{ color: 'rgb(var(--fg-3))' }}
                                            />
                                            <input
                                                id="password"
                                                name="password"
                                                type={showPassword ? 'text' : 'password'}
                                                placeholder="••••••••"
                                                required
                                                minLength={8}
                                                autoFocus
                                                className="w-full h-12 pl-10 pr-11 rounded-xl text-sm outline-none transition-all"
                                                style={{
                                                    background: 'rgb(var(--tint) / 0.06)',
                                                    border: '1px solid rgb(var(--tint) / 0.1)',
                                                    color: 'rgb(var(--tint) / 0.9)',
                                                    caretColor: '#0066FF',
                                                }}
                                                onFocus={e => {
                                                    e.currentTarget.style.border = '1px solid rgba(0,102,255,0.60)';
                                                    e.currentTarget.style.background = 'rgb(var(--tint) / 0.08)';
                                                    e.currentTarget.style.boxShadow = '0 0 0 3px rgba(0,102,255,0.12)';
                                                }}
                                                onBlur={e => {
                                                    e.currentTarget.style.border = '1px solid rgb(var(--tint) / 0.1)';
                                                    e.currentTarget.style.background = 'rgb(var(--tint) / 0.06)';
                                                    e.currentTarget.style.boxShadow = 'none';
                                                }}
                                            />
                                            <button
                                                type="button"
                                                onClick={() => setShowPassword(v => !v)}
                                                className="absolute right-3.5 top-1/2 -translate-y-1/2 p-0.5"
                                                style={{ color: 'rgb(var(--fg-3))' }}
                                                tabIndex={-1}
                                            >
                                                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                            </button>
                                        </div>
                                    </div>

                                    {/* Confirm Password */}
                                    <div className="space-y-2">
                                        <label
                                            htmlFor="confirmPassword"
                                            className="block text-xs font-medium "
                                            style={{ color: 'rgb(var(--fg-3))', letterSpacing: '0.06em' }}
                                        >
                                            Confirm Password
                                        </label>
                                        <div className="relative">
                                            <Lock
                                                className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 pointer-events-none"
                                                style={{ color: 'rgb(var(--fg-3))' }}
                                            />
                                            <input
                                                id="confirmPassword"
                                                name="confirmPassword"
                                                type={showConfirm ? 'text' : 'password'}
                                                placeholder="••••••••"
                                                required
                                                className="w-full h-12 pl-10 pr-11 rounded-xl text-sm outline-none transition-all"
                                                style={{
                                                    background: 'rgb(var(--tint) / 0.06)',
                                                    border: '1px solid rgb(var(--tint) / 0.1)',
                                                    color: 'rgb(var(--tint) / 0.9)',
                                                    caretColor: '#0066FF',
                                                }}
                                                onFocus={e => {
                                                    e.currentTarget.style.border = '1px solid rgba(0,102,255,0.60)';
                                                    e.currentTarget.style.background = 'rgb(var(--tint) / 0.08)';
                                                    e.currentTarget.style.boxShadow = '0 0 0 3px rgba(0,102,255,0.12)';
                                                }}
                                                onBlur={e => {
                                                    e.currentTarget.style.border = '1px solid rgb(var(--tint) / 0.1)';
                                                    e.currentTarget.style.background = 'rgb(var(--tint) / 0.06)';
                                                    e.currentTarget.style.boxShadow = 'none';
                                                }}
                                            />
                                            <button
                                                type="button"
                                                onClick={() => setShowConfirm(v => !v)}
                                                className="absolute right-3.5 top-1/2 -translate-y-1/2 p-0.5"
                                                style={{ color: 'rgb(var(--fg-3))' }}
                                                tabIndex={-1}
                                            >
                                                {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                            </button>
                                        </div>
                                    </div>

                                    <button
                                        type="submit"
                                        disabled={isPending || !accessToken}
                                        className="w-full h-12 rounded-xl inline-flex items-center justify-center gap-2 text-sm font-semibold transition-opacity mt-2 disabled:cursor-not-allowed"
                                        style={{
                                            background: '#0066FF',
                                            color: '#fff',
                                            opacity: isPending || !accessToken ? 0.6 : 1,

                                        }}
                                        onMouseEnter={e => { if (!isPending && accessToken) e.currentTarget.style.opacity = '0.9'; }}
                                        onMouseLeave={e => { if (!isPending && accessToken) e.currentTarget.style.opacity = '1'; }}
                                    >
                                        {isPending ? (
                                            <Loader2 className="h-4 w-4 animate-spin" />
                                        ) : (
                                            <>
                                                Update Password
                                                <ArrowRight className="h-4 w-4" />
                                            </>
                                        )}
                                    </button>
                                </form>

                                <button
                                    type="button"
                                    onClick={() => router.push('/')}
                                    className="w-full text-center text-[13px] font-medium transition-colors"
                                    style={{ color: 'rgb(var(--fg-3))', background: 'none', border: 'none', cursor: 'pointer' }}
                                    onMouseEnter={e => (e.currentTarget.style.color = '#0066FF')}
                                    onMouseLeave={e => (e.currentTarget.style.color = 'rgb(var(--fg-3))')}
                                >
                                    Back to Login
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
