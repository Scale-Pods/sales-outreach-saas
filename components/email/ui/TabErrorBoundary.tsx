'use client';

import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface TabErrorBoundaryProps {
  tabName: string;
  children: React.ReactNode;
}

interface TabErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class TabErrorBoundary extends React.Component<
  TabErrorBoundaryProps,
  TabErrorBoundaryState
> {
  constructor(props: TabErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: null };
  }

  static getDerivedStateFromError(error: Error): TabErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error(`[TabErrorBoundary:${this.props.tabName}]`, error, info.componentStack);
    try {
      void fetch('/api/email/telemetry/client-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: error?.message || `Render error in ${this.props.tabName}`,
          route: typeof window !== 'undefined' ? window.location.pathname + window.location.search : '/',
          errorCode: 'TAB_ERROR_BOUNDARY',
          componentStack: info?.componentStack?.slice(0, 1200) || undefined,
          boundary: `TabErrorBoundary:${this.props.tabName}`,
        }),
      }).catch(() => {});
    } catch {}
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="max-w-lg mx-auto my-12 p-6 rounded-xl bg-[#101013] border border-white/[0.08] text-center space-y-3">
          <div className="w-10 h-10 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-5 h-5 text-rose-400" strokeWidth={1.75} />
          </div>
          <h3 className="text-sm font-semibold text-white">
            Unable to render {this.props.tabName}
          </h3>
          <p className="text-xs text-zinc-400 break-words">
            {this.state.errorMessage}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, errorMessage: null })}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#16161A] hover:bg-white/[0.06] border border-white/[0.08] text-xs font-medium text-white transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Retry View</span>
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
