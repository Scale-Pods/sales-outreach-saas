'use client';

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Logo, LogoMark } from "@/components/brand/logo";
import { AuthForms } from "./auth-forms";
import Image from "next/image";

interface AuthModalProps {
    isOpen: boolean;
    onClose: () => void;
    defaultMode?: 'login' | 'forgot' | 'signup';
}

export function AuthModal({ isOpen, onClose, defaultMode = 'login' }: AuthModalProps) {
    return (
        <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
            <DialogContent
                className="max-w-md p-0 overflow-hidden"
                style={{
                    background: 'rgba(28,28,30,0.90)',
                    backdropFilter: 'blur(60px) saturate(180%)',
                    WebkitBackdropFilter: 'blur(60px) saturate(180%)',
                    border: 'none',
                    borderRadius: 28,
                    boxShadow: '0 8px 16px rgba(0,0,0,0.24), 0 32px 64px rgba(0,0,0,0.48), inset 0 1px 0 rgba(255,255,255,0.08)',
                    outline: '1px solid rgba(255,255,255,0.08)',
                    outlineOffset: -1,
                }}
            >
                <DialogHeader className="sr-only">
                    <DialogTitle>Authentication</DialogTitle>
                    <DialogDescription>
                        Authenticate to access your dashboard.
                    </DialogDescription>
                </DialogHeader>

                <div className="relative p-8 pt-10">
                    {/* Ambient top glow */}
                    <div
                        style={{
                            position: 'absolute',
                            top: -60,
                            left: '50%',
                            transform: 'translateX(-50%)',
                            width: 240,
                            height: 120,
                            background: 'rgba(0,102,255,0.24)',
                            filter: 'blur(60px)',
                            borderRadius: '50%',
                            pointerEvents: 'none',
                        }}
                    />

                    {/* ScalePods wordmark — white type needs a dark tile behind it */}
                    <div className="flex justify-center mb-8 relative">
                        <Logo size={40} />
                    </div>

                    <AuthForms defaultMode={defaultMode} onSuccess={onClose} />
                </div>
            </DialogContent>
        </Dialog>
    );
}
