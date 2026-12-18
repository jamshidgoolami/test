'use client';

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Optional short identifier shown only in the console log. */
  scope?: string;
  /** Change this value to reset the boundary (for example when the selected note changes). */
  resetKey?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Catches render errors in one part of the UI so the rest of the app stays usable. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[ui:${this.props.scope ?? 'panel'}] render error:`, error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex h-full items-center justify-center p-6" role="alert">
        <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-5 text-center shadow-sm">
          <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-2xl bg-danger-soft text-danger">
            <AlertTriangle className="h-5 w-5" aria-hidden />
          </span>
          <p className="mt-3 text-sm font-semibold text-ink">خطا در نمایش این بخش / This section failed to load</p>
          <p className="mt-1 text-[12px] leading-6 text-muted">
            بقیه برنامه همچنان کار می‌کند. دوباره تلاش کنید.
            <br />
            The rest of the app still works. Try again.
          </p>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="mt-4 inline-flex h-8 items-center justify-center gap-1.5 rounded-xl bg-primary px-3 text-xs font-medium text-white transition hover:bg-primary-strong"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            تلاش دوباره / Try again
          </button>
        </div>
      </div>
    );
  }
}
