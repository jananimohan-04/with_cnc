// Whole-app safety net: if a page crashes while drawing, show what happened (and a way out)
// instead of a blank screen.

import { Component, type ReactNode } from 'react';

export class AppCrashScreen extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    console.error('App crashed:', error, info?.componentStack);
  }

  render() {
    const e = this.state.error;
    if (!e) return this.props.children;
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="w-full max-w-xl rounded-2xl bg-white p-6 shadow-2xl ring-1 ring-slate-200">
          <h1 className="text-base font-bold text-rose-700">This page could not open</h1>
          <p className="mt-1 text-sm text-slate-600">Please send a screenshot of this box to support so it can be fixed.</p>
          <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
            {`${e.name}: ${e.message}\n\n${String(e.stack || '').split('\n').slice(1, 8).join('\n')}`}
          </pre>
          <div className="mt-4 flex flex-wrap gap-2">
            <button onClick={() => window.location.reload()} className="h-9 rounded-lg bg-orange-600 px-4 text-sm font-bold text-white">Reload</button>
            <button onClick={() => { window.location.href = '/dashboard'; }} className="h-9 rounded-lg border border-slate-200 px-4 text-sm font-semibold text-slate-700">Go to Report</button>
          </div>
        </div>
      </div>
    );
  }
}
