'use client';

import { useState, useActionState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Mail, Lock, ArrowRight, Loader2, CheckCircle2, Eye, EyeOff, User, Building2 } from 'lucide-react';
import { login, forgotPassword, signup } from '@/app/actions/auth';

type AuthMode = 'login' | 'forgot' | 'signup';

const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '11px 14px 11px 42px',
    borderRadius: 12,
    fontSize: 15,
    fontWeight: 400,
    letterSpacing: '-0.011em',
    background: 'rgba(255,255,255,0.07)',
    border: '1px solid rgba(255,255,255,0.10)',
    color: 'rgba(255,255,255,0.88)',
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
                color: '#8E8E93', pointerEvents: 'none', display: 'flex',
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
                    e.currentTarget.style.borderColor = 'rgba(255,255,255,0.10)';
                    e.currentTarget.style.boxShadow = 'none';
                }}
                style={{
                    ...inputStyle,
                    paddingRight: isPassword ? 42 : 14,
                    borderColor: focused ? '#0A84FF' : 'rgba(255,255,255,0.10)',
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
                        display: 'flex', color: '#8E8E93',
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

    const [loginState, loginAction, isLoginPending] = useActionState(login, null as any);
    const [forgotState, forgotAction, isForgotPending] = useActionState(forgotPassword, null as any);
    const [signupState, signupAction, isSignupPending] = useActionState(signup, null as any);

    useEffect(() => {
        if (signupState?.success) {
            onSuccess?.();
            // full load: fresh per-workspace state, and new users land on the dashboard where onboarding starts
            window.location.href = '/dashboard';
        }
    }, [signupState, router, onSuccess]);

    useEffect(() => {
        if (loginState?.success) {
            onSuccess?.();
            let target = '/dashboard';
            if (typeof window !== 'undefined') {
                const params = new URLSearchParams(window.location.search);
                const rawNext = params.get('next') || params.get('returnTo') || '';
                if (rawNext.startsWith('/') && !rawNext.startsWith('//') && !rawNext.startsWith('/\\')) {
                    target = rawNext;
                }
            }
            window.location.href = target;
        }
    }, [loginState, router, onSuccess]);

    const error = mode === 'signup' ? signupState?.error : mode === 'login' ? loginState?.error : forgotState?.error;
    const isPending = isLoginPending || isForgotPending || isSignupPending;

    const labelStyle: React.CSSProperties = {
        fontSize: 11,
        fontWeight: 600,
        letterSpacing: '0.04em',
        textTransform: 'uppercase',
        color: 'rgba(255,255,255,0.30)',
        display: 'block',
        marginBottom: 6,
    };

    if (mode === 'forgot' && forgotState?.success) {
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
                <h2 style={{ fontSize: 22, fontWeight: 600, color: 'rgba(255,255,255,0.92)', letterSpacing: '-0.022em', marginBottom: 8 }}>
                    Check Your Email
                </h2>
                <p style={{ fontSize: 14, color: 'rgba(255,255,255,0.44)', lineHeight: 1.6, marginBottom: 16 }}>
                    If an account exists for that address, you&apos;ll receive a password reset link shortly.
                </p>
                {forgotState?.demoResetUrl && (
                    <a
                        href={forgotState.demoResetUrl}
                        style={{
                            display: 'block', fontSize: 12, color: '#0A84FF', wordBreak: 'break-all',
                            padding: '10px 12px', marginBottom: 20, borderRadius: 10,
                            background: 'rgba(10,132,255,0.08)', border: '1px solid rgba(10,132,255,0.18)',
                        }}
                    >
                        Demo mode: open your reset link
                    </a>
                )}
                <button
                    onClick={() => setMode('login')}
                    style={{ fontSize: 13, fontWeight: 600, color: '#0A84FF', background: 'none', border: 'none', cursor: 'pointer' }}
                >
                    Back to Login
                </button>
            </div>
        );
    }

    return (
        <div style={{ width: '100%' }}>
            {/* Heading */}
            <div style={{ textAlign: 'center', marginBottom: 28 }}>
                <h2 style={{
                    fontSize: 26, fontWeight: 600, letterSpacing: '-0.022em',
                    color: 'rgba(255,255,255,0.92)', marginBottom: 6,
                }}>
                    {mode === 'login' ? 'Welcome Back' : mode === 'signup' ? 'Create your workspace' : 'Reset Password'}
                </h2>
                <p style={{ fontSize: 14, color: 'rgba(255,255,255,0.40)', letterSpacing: '-0.011em', fontWeight: 400 }}>
                    {mode === 'login'
                        ? 'Enter your credentials to access your dashboard'
                        : mode === 'signup'
                            ? 'Start calling leads with your own AI voice agent'
                            : 'Enter your email to receive a reset link'}
                </p>
            </div>

            {mode === 'login' && (
                <div style={{
                    padding: '10px 12px', borderRadius: 10, marginBottom: 16,
                    background: 'rgba(0,102,255,0.08)', border: '1px solid rgba(0,102,255,0.18)',
                    fontSize: 12, lineHeight: 1.6, color: 'rgba(235,235,245,0.62)', textAlign: 'center',
                }}>
                    <strong style={{ color: 'rgba(255,255,255,0.86)' }}>Demo workspace</strong>
                    <br />
                    demo@scalepods.co · ScalePods2026!
                </div>
            )}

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

            <form key={mode} action={mode === 'login' ? loginAction : mode === 'signup' ? signupAction : forgotAction} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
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
                {mode === 'forgot' && (
                    <input type="hidden" name="origin" value={typeof window !== 'undefined' ? window.location.origin : ''} />
                )}
                <div>
                    <label htmlFor="email" style={labelStyle}>Email Address</label>
                    <StyledInput id="email" name="email" type="email" placeholder="name@example.com" required />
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
                                onClick={() => setMode('forgot')}
                                style={{
                                    fontSize: 11, fontWeight: 600, color: 'rgba(255,255,255,0.30)',
                                    background: 'none', border: 'none', cursor: 'pointer',
                                    letterSpacing: '0.04em', textTransform: 'uppercase',
                                    transition: 'color 130ms ease',
                                }}
                                onMouseEnter={e => (e.currentTarget.style.color = '#0A84FF')}
                                onMouseLeave={e => (e.currentTarget.style.color = 'rgba(255,255,255,0.30)')}
                            >
                                Forgot?
                            </button>
                        </div>
                        <StyledInput id="password" name="password" type="password" placeholder="••••••••" required />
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
                        background: isPending ? 'rgba(10,132,255,0.60)' : '#0A84FF',
                        border: 'none',
                        cursor: isPending ? 'not-allowed' : 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                        letterSpacing: '-0.01em',
                        boxShadow: '0 2px 8px rgba(10,132,255,0.30)',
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
                <div style={{ textAlign: 'center', marginTop: 18, fontSize: 13, color: 'rgba(255,255,255,0.44)' }}>
                    {mode === 'login' ? 'New to ScalePods? ' : 'Already have an account? '}
                    <button
                        type="button"
                        onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}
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
