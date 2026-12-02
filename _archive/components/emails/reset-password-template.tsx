import * as React from 'react';

interface ResetPasswordEmailProps {
    fullName: string;
    resetLink: string;
}

export const ResetPasswordEmail: React.FC<Readonly<ResetPasswordEmailProps>> = ({
    fullName,
    resetLink,
}) => (
    <div style={{
        backgroundColor: '#0a0a0a',
        color: '#ffffff',
        fontFamily: 'sans-serif',
        padding: '40px 20px',
        textAlign: 'center',
        borderRadius: '12px'
    }}>
        <div style={{
            marginBottom: '30px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '10px'
        }}>
            <img
                src="/scalepods-mark.png"
                alt="ScalePods"
                width="36"
                height="36"
                style={{ width: '36px', height: '36px', display: 'block', borderRadius: '10px' }}
            />
            <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', lineHeight: 1.1 }}>
                <span style={{ fontSize: '18px', fontWeight: 700, color: '#ffffff', letterSpacing: '-0.02em' }}>ScalePods</span>
                <span style={{ fontSize: '10px', fontWeight: 600, color: '#00C48C', letterSpacing: '0.16em' }}>SALES OS</span>
            </span>
        </div>

        <h1 style={{
            fontSize: '24px',
            fontWeight: 'bold',
            marginBottom: '20px',
            background: 'linear-gradient(to right, #4d9fff, #00c48c)',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent'
        }}>
            Reset Your Password
        </h1>

        <p style={{ color: '#a1a1aa', fontSize: '16px', lineHeight: '1.5', marginBottom: '30px' }}>
            Hello {fullName},<br />
            We received a request to reset the password for your ScalePods Sales OS account.
        </p>

        <a href={resetLink} style={{
            display: 'inline-block',
            backgroundColor: '#0066FF',
            color: '#ffffff',
            fontWeight: 'bold',
            padding: '12px 30px',
            borderRadius: '9999px',
            textDecoration: 'none',
            fontSize: '16px',
            boxShadow: '0 4px 15px rgba(0, 102, 255, 0.35)'
        }}>
            Reset Password
        </a>

        <p style={{ color: '#71717a', fontSize: '14px', marginTop: '30px', fontStyle: 'italic' }}>
            If you didn't request this, you can safely ignore this email. This link will expire in 1 hour.
        </p>

        <div style={{
            marginTop: '40px',
            paddingTop: '20px',
            borderTop: '1px solid #27272a',
            fontSize: '12px',
            color: '#52525b'
        }}>
            © 2026 ScalePods. ScalePods Sales OS — sales outreach, simplified.
        </div>
    </div>
);
