'use client';

import { useState, useActionState, useEffect, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Mail, Lock, ArrowRight, Loader2, CheckCircle2, Eye, EyeOff, User, Building2 } from 'lucide-react';
import { login, forgotPassword, signup, googleSignIn, googleSignInAvailable } from '@/app/actions/auth';
import { validateWorkEmail } from '@/lib/platform/domain-restrictions';
import { sanitizeLocalRedirectPath } from '@/lib/email/url-safety';
import Link from 'next/link';
import { Checkbox } from '@/components/ui/checkbox';

const nextPath = () => {
    const q = new URLSearchParams(window.location.search);
    return sanitizeLocalRedirectPath(q.get('next') || q.get('returnTo'), '/dashboard');
};

function GoogleMark() {
    return (
        <svg width="17" height="17" viewBox="0 0 48 48" aria-hidden="true">
            <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.7 17.7 9.5 24 9.5z" />
            <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.1 5.3-4.6 6.9l7.4 5.7c4.4-4 6.9-10 6.9-17.1z" />
            <path fill="#FBBC05" d="M10.5 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8l7.9-6.1z" />
            <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.9 2.3-8.5 2.3-6.3 0-11.6-4.2-13.5-9.9l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
        </svg>
    );
}

type AuthMode = 'login' | 'forgot' | 'signup';

const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '11px 14px 11px 42px',
    borderRadius: 12,
    fontSize: 15,
    fontWeight: 400,
    letterSpacing: '-0.011em',
    background: 'rgb(var(--tint) / 0.07)',
    border: '1px solid rgb(var(--tint) / 0.16)',
    color: 'rgb(var(--fg))',
    outline: 'none',
    transition: 'border-color 150ms ease, box-shadow 150ms ease',
    boxSizing: 'border-box',
};

function StyledInput({ id, name, type, placeholder, required, icon }: {
    id: string; name: string; type: string; placeholder: string; required?: boolean; icon?: 'user' | 'company';
}) {
    const [focused, setFocused] = useState(false);
    const [visible, setVisible] = useState(false);
    const isPassword = type === 'password';
    return (
        <div style={{ position: 'relative' }}>
            <div style={{
                position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)',
                color: 'rgb(var(--fg-3))', pointerEvents: 'none', display: 'flex',
            }}>
                {icon === 'user' ? <User size={16} /> : icon === 'company' ? <Building2 size={16} /> : type === 'email' ? <Mail size={16} /> : <Lock size={16} />}
            </div>
            <input
                id={id}
                className="auth-input"
                name={name}
                type={isPassword && visible ? 'text' : type}
                placeholder={placeholder}
                required={required}
                onFocus={e => {
                    setFocused(true);
                    e.currentTarget.style.borderColor = '#0A84FF';
                    e.currentTarget.style.boxShadow = '0 0 0 3px rgba(10,132,255,0.22)';
                }}
                onBlur={e => {
                    setFocused(false);
                    e.currentTarget.style.borderColor = 'rgb(var(--tint) / 0.1)';
                    e.currentTarget.style.boxShadow = 'none';
                }}
                style={{
                    ...inputStyle,
                    paddingRight: isPassword ? 42 : 14,
                    borderColor: focused ? '#0A84FF' : 'rgb(var(--tint) / 0.1)',
                }}
            />
            {isPassword && (
                <button
                    type="button"
                    onClick={() => setVisible(v => !v)}
                    aria-label={visible ? 'Hide password' : 'Show password'}
                    title={visible ? 'Hide password' : 'Show password'}
                    style={{
                        position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)',
                        background: 'none', border: 'none', cursor: 'pointer', padding: 4,
                        display: 'flex', color: 'rgb(var(--fg-3))',
                    }}
                    onMouseEnter={e => (e.currentTarget.style.color = '#0A84FF')}
                    onMouseLeave={e => (e.currentTarget.style.color = '#8E8E93')}
                >
                    {visible ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
            )}
        </div>
    );
}

export function AuthForms({ defaultMode = 'login', onSuccess }: { defaultMode?: AuthMode, onSuccess?: () => void }) {
    const [mode, setMode] = useState<AuthMode>(defaultMode);
    const router = useRouter();

    const [forgotResetNonce, setForgotResetNonce] = useState(0);
    const [loginState, loginAction, isLoginPending] = useActionState(login, null as any);
    const [forgotState, forgotAction, isForgotPending] = useActionState(forgotPassword, null as any);
    const [signupState, signupAction, isSignupPending] = useActionState(signup, null as any);
    const [, startTransition] = useTransition();
    const [blocked, setBlocked] = useState<string | null>(null);
    const [checking, setChecking] = useState(false);
    const [google, setGoogle] = useState(false);
    const [remember, setRemember] = useState(true); // one choice for both ways of signing in
    useEffect(() => {
        googleSignInAvailable().then(setGoogle).catch(() => setGoogle(false));
    }, []);

    const continueWithGoogle = async () => {
        setBlocked(null);
        setChecking(true);
        const r = await googleSignIn(nextPath(), mode === 'signup' ? 'signup' : 'login', remember).catch(() => ({ url: undefined, error: 'Could not start Google sign-in.' }));
        if (r.url) window.location.href = r.url;
        else {
            setChecking(false);
            setBlocked(r.error ?? 'Could not start Google sign-in.');
        }
    };

    // submitted by hand so a refused attempt keeps what was typed
    const submit = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        setBlocked(null);
        const data = new FormData(e.currentTarget);
        if (remember) data.set('remember', 'on');
        if (mode === 'signup') {
            if (data.get('accept') !== 'on') return setBlocked('Please accept the Terms and Privacy Policy to continue.');
            const email = String(data.get('email') || '').trim();
            const local = validateWorkEmail(email);
            if (!local.allowed) return setBlocked(local.reason ?? 'Use your work email.');
            setChecking(true);
            const r = await fetch('/api/auth/check-domain', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) })
                .then((x) => x.json())
                .catch(() => null);
            setChecking(false);
            if (r && r.allowed === false) return setBlocked(r.reason ?? 'This email cannot create an account.');
        }
        startTransition(() => (mode === 'login' ? loginAction : mode === 'signup' ? signupAction : forgotAction)(data));
    };

    useEffect(() => {
        if (loginState?.success) {
            onSuccess?.();
            window.location.href = nextPath();
        }
    }, [loginState, router, onSuccess]);

    const error = blocked ?? (mode === 'signup' ? signupState?.error : mode === 'login' ? loginState?.error : forgotState?.error);
    const isPending = isLoginPending || isForgotPending || isSignupPending || checking;

    const labelStyle: React.CSSProperties = {
        fontSize: 11,
        fontWeight: 600,
        letterSpacing: '0.04em',
        textTransform: '',
        color: 'rgb(var(--fg-2))',
        display: 'block',
        marginBottom: 6,
    };

    if (mode === 'signup' && signupState?.verify) {
        return (
            <div style={{ textAlign: 'center', padding: '8px 0 16px' }}>
                <CheckCircle2 size={40} color="#30D158" style={{ margin: '0 auto 16px' }} />
                <h2 style={{ fontSize: 22, fontWeight: 600, color: 'rgb(var(--tint) / 0.92)', marginBottom: 8 }}>Confirm your email</h2>
                <p style={{ fontSize: 14, color: 'rgb(var(--fg-3))', lineHeight: 1.6 }}>
                    We sent a link to <strong style={{ overflowWrap: 'anywhere' }}>{signupState.verify}</strong>. Open it to finish, then sign in. Check spam if it isn&apos;t there in a few minutes.
                </p>
                <a href="/auth" style={{ display: 'inline-block', marginTop: 18, fontSize: 13, fontWeight: 600, color: '#0A84FF' }}>Go to sign in</a>
            </div>
        );
    }

    if (mode === 'forgot' && forgotState?.success && forgotResetNonce < (forgotState.requestedAt || 1)) {
        return (
            <div style={{ textAlign: 'center', padding: '8px 0 16px' }}>
                <div style={{
                    width: 56, height: 56, borderRadius: '50%',
                    background: 'rgba(48,209,88,0.15)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    margin: '0 auto 20px',
                }}>
                    <CheckCircle2 size={26} color="#30D158" />
                </div>
                <h2 style={{ fontSize: 22, fontWeight: 600, color: 'rgb(var(--tint) / 0.92)', letterSpacing: '-0.022em', marginBottom: 8 }}>
                    Check Your Email
                </h2>
                <p style={{ fontSize: 14, color: 'rgb(var(--fg-3))', lineHeight: 1.6, marginBottom: 16 }}>
                    If an account exists for that address, you&apos;ll receive a password reset link shortly.
                </p>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16 }}>
                    <button
                        type="button"
                        onClick={() => setForgotResetNonce(Date.now())}
                        style={{ fontSize: 13, fontWeight: 600, color: '#0A84FF', background: 'none', border: 'none', cursor: 'pointer' }}
                    >
                        Didn&apos;t receive it? Send again
                    </button>
                    <button
                        type="button"
                        onClick={() => setMode('login')}
                        style={{ fontSize: 13, fontWeight: 600, color: 'rgb(var(--fg-2))', background: 'none', border: 'none', cursor: 'pointer' }}
                    >
                        Back to Login
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div style={{ width: '100%' }}>
            {/* Heading */}
            <div style={{ textAlign: 'center', marginBottom: 28 }}>
                <h2 style={{
                    fontSize: 26, fontWeight: 600, letterSpacing: '-0.022em',
                    color: 'rgb(var(--tint) / 0.92)', marginBottom: 6,
                }}>
                    {mode === 'login' ? 'Welcome Back' : mode === 'signup' ? 'Create your workspace' : 'Reset Password'}
                </h2>
                <p style={{ fontSize: 14, color: 'rgb(var(--fg-3))', letterSpacing: '-0.011em', fontWeight: 400 }}>
                    {mode === 'login'
                        ? 'Enter your credentials to access your dashboard'
                        : mode === 'signup'
                            ? 'Start calling leads with your own AI voice agent'
                            : 'Enter your email to receive a reset link'}
                </p>
            </div>

            {/* Error */}
            {error && (
                <div style={{
                    padding: '10px 14px', borderRadius: 10, marginBottom: 16,
                    background: 'rgba(255,69,58,0.12)',
                    border: '1px solid rgba(255,69,58,0.22)',
                    color: '#FF453A', fontSize: 13, fontWeight: 500, textAlign: 'center',
                }}>
                    {error}
                </div>
            )}

            {(mode === 'login' || (mode === 'signup' && google)) && (
                <div className="mb-3 flex items-start gap-2.5 text-[12.5px] leading-relaxed text-fg-2">
                    <Checkbox id="remember" checked={remember} onCheckedChange={(v) => setRemember(v === true)} className="mt-0.5 !rounded-[4px] border-tint/30 data-[state=checked]:text-white" />
                    <label htmlFor="remember">
                        Keep me signed in on this browser for 30 days. <span className="text-fg-3">Don&apos;t tick this on a shared computer.</span>
                    </label>
                </div>
            )}

            {google && mode !== 'forgot' && (
                <>
                    <button type="button" onClick={continueWithGoogle} disabled={isPending} className="sp-btn w-full justify-center gap-2 border border-line bg-surface text-fg" style={{ height: 44 }}>
                        <GoogleMark /> {mode === 'login' ? 'Sign in with Google' : 'Sign up with Google'}
                    </button>
                    <p className="mt-2 text-center text-[11.5px] leading-relaxed text-fg-3">
                        By continuing with Google you accept the <Link href="/terms" target="_blank" className="underline">Terms</Link> and <Link href="/privacy" target="_blank" className="underline">Privacy Policy</Link>.
                    </p>
                    <div className="my-4 flex items-center gap-3 text-[11.5px] text-fg-3">
                        <span className="h-px flex-1 bg-line" /> or with email <span className="h-px flex-1 bg-line" />
                    </div>
                </>
            )}

            <form key={mode} onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {mode === 'signup' && (
                    <>
                        <div>
                            <label htmlFor="name" style={labelStyle}>Your name</label>
                            <StyledInput id="name" name="name" type="text" placeholder="Jane Doe" required icon="user" />
                        </div>
                        <div>
                            <label htmlFor="company" style={labelStyle}>Company</label>
                            <StyledInput id="company" name="company" type="text" placeholder="Acme Inc." icon="company" />
                        </div>
                    </>
                )}
                <div>
                    <label htmlFor="email" style={labelStyle}>{mode === 'signup' ? 'Work email' : 'Email address'}</label>
                    <StyledInput id="email" name="email" type="email" placeholder="name@yourcompany.com" required />
                </div>

                {mode === 'signup' && (
                    <div>
                        <label htmlFor="password" style={labelStyle}>Password (min 8 characters)</label>
                        <StyledInput id="password" name="password" type="password" placeholder="••••••••" required />
                    </div>
                )}

                {mode === 'login' && (
                    <div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                            <label htmlFor="password" style={{ ...labelStyle, marginBottom: 0 }}>Password</label>
                            <button
                                type="button"
                                onClick={() => (setBlocked(null), setMode('forgot'))}
                                style={{
                                    fontSize: 11, fontWeight: 600, color: 'rgb(var(--fg-2))',
                                    background: 'none', border: 'none', cursor: 'pointer',
                                    letterSpacing: '0.04em', textTransform: '',
                                    transition: 'color 130ms ease',
                                }}
                                onMouseEnter={e => (e.currentTarget.style.color = '#0A84FF')}
                                onMouseLeave={e => (e.currentTarget.style.color = 'rgb(var(--tint) / 0.3)')}
                            >
                                Forgot?
                            </button>
                        </div>
                        <StyledInput id="password" name="password" type="password" placeholder="••••••••" required />
                    </div>
                )}

                {mode === 'signup' && (
                    <div className="space-y-2.5 text-[12.5px] leading-relaxed text-fg-2">
                        <div className="flex items-start gap-2.5">
                            <Checkbox id="accept" name="accept" className="mt-0.5 !rounded-[4px] border-tint/30 data-[state=checked]:text-white" />
                            <label htmlFor="accept">
                                I agree to the <Link href="/terms" target="_blank" className="text-brand underline">Terms &amp; Conditions</Link> and <Link href="/privacy" target="_blank" className="text-brand underline">Privacy Policy</Link>.
                            </label>
                        </div>
                        <div className="flex items-start gap-2.5">
                            <Checkbox id="marketing" name="marketing" className="mt-0.5 !rounded-[4px] border-tint/30 data-[state=checked]:text-white" />
                            <label htmlFor="marketing">
                                Send me product news and offers (optional). <Link href="/legal/marketing-consent" target="_blank" className="underline">Details</Link>
                            </label>
                        </div>
                    </div>
                )}

                <button
                    type="submit"
                    disabled={isPending}
                    style={{
                        marginTop: 6,
                        width: '100%',
                        padding: '12px 20px',
                        borderRadius: 12,
                        fontSize: 15,
                        fontWeight: 600,
                        color: '#ffffff',
                        background: isPending ? 'rgba(0,102,255,0.60)' : '#0066FF',
                        border: 'none',
                        cursor: isPending ? 'not-allowed' : 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                        letterSpacing: '-0.01em',
                        boxShadow: '0 2px 8px rgba(0,102,255,0.30)',
                        transition: 'opacity 150ms ease, transform 100ms ease',
                    }}
                    onMouseEnter={e => { if (!isPending) e.currentTarget.style.opacity = '0.88'; }}
                    onMouseLeave={e => { e.currentTarget.style.opacity = '1'; }}
                    onMouseDown={e => { if (!isPending) e.currentTarget.style.transform = 'scale(0.97)'; }}
                    onMouseUp={e => { e.currentTarget.style.transform = 'scale(1)'; }}
                >
                    {isPending ? (
                        <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} />
                    ) : (
                        <>
                            {mode === 'login' ? 'Sign In' : mode === 'signup' ? 'Create account' : 'Send Reset Link'}
                            <ArrowRight size={15} />
                        </>
                    )}
                </button>
            </form>

            {mode !== 'forgot' && (
                <div style={{ textAlign: 'center', marginTop: 18, fontSize: 13, color: 'rgb(var(--fg-3))' }}>
                    {mode === 'login' ? 'New to ScalePods? ' : 'Already have an account? '}
                    <button
                        type="button"
                        onClick={() => (setBlocked(null), setMode(mode === 'login' ? 'signup' : 'login'))}
                        style={{ fontSize: 13, fontWeight: 600, color: '#0A84FF', background: 'none', border: 'none', cursor: 'pointer' }}
                    >
                        {mode === 'login' ? 'Create an account' : 'Sign in'}
                    </button>
                </div>
            )}

            {mode === 'forgot' && (
                <div style={{ textAlign: 'center', marginTop: 18 }}>
                    <button
                        onClick={() => setMode('login')}
                        style={{ fontSize: 13, fontWeight: 600, color: '#0A84FF', background: 'none', border: 'none', cursor: 'pointer' }}
                    >
                        Back to Login
                    </button>
                </div>
            )}
        </div>
    );
}
