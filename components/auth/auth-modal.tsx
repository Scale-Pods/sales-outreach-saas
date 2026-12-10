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
                    background: 'rgb(var(--surface-3) / 0.9)',
                    backdropFilter: 'blur(60px) saturate(180%)',
                    WebkitBackdropFilter: 'blur(60px) saturate(180%)',
                    border: 'none',
                    borderRadius: 28,
                    boxShadow: '0 8px 16px rgba(0,0,0,0.24), 0 32px 64px rgba(0,0,0,0.48)',
                    outline: '1px solid rgb(var(--tint) / 0.08)',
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

                    {/* ScalePods wordmark */}
                    <div className="flex justify-center mb-8 relative">
                        <Logo size={40} />
                    </div>

                    <AuthForms defaultMode={defaultMode} onSuccess={onClose} />
                </div>
            </DialogContent>
        </Dialog>
    );
}
