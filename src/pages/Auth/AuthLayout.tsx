import type { FormEvent, ReactNode } from 'react';
import { ShieldCheck, XCircle } from 'lucide-react';
import { Spinner } from '@/components/common/ui';

export function AuthLayout({ title, subtitle, children, footer }: { title: string; subtitle: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-10 bg-surface-950">
      <div className="w-full max-w-md">
        <div className="flex items-center justify-center gap-3 mb-8">
          <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-blue-500 to-violet-500 flex items-center justify-center shadow-glow-blue">
            <ShieldCheck className="w-5 h-5 text-white" />
          </div>
          <div>
            <p className="text-base font-bold text-white tracking-wide">OSEC</p>
            <p className="text-[10px] text-slate-500 leading-tight">Security Platform</p>
          </div>
        </div>
        <div className="glass-panel p-7">
          <h1 className="text-xl font-bold text-white tracking-tight">{title}</h1>
          <p className="text-sm text-slate-400 mt-1 mb-6">{subtitle}</p>
          {children}
        </div>
        {footer && <p className="text-sm text-slate-400 text-center mt-5">{footer}</p>}
      </div>
    </main>
  );
}

export function AuthForm({ onSubmit, busy, error, submitLabel, children }: {
  onSubmit: () => void; busy: boolean; error: string; submitLabel: string; children: ReactNode;
}) {
  const submit = (e: FormEvent) => { e.preventDefault(); if (!busy) onSubmit(); };
  return (
    <form onSubmit={submit} className="space-y-4">
      {children}
      {error && (
        <p role="alert" className="flex items-start gap-2.5 px-3.5 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
          <XCircle className="w-4 h-4 shrink-0" /> {error}
        </p>
      )}
      <button type="submit" disabled={busy} className="btn-primary w-full">{busy && <Spinner />} {submitLabel}</button>
    </form>
  );
}

export function Field({ label, value, onChange, type = 'text', hint, ...rest }: {
  label: string; value: string; onChange: (v: string) => void; type?: string; hint?: string;
  autoComplete?: string; autoFocus?: boolean; minLength?: number; maxLength?: number; inputMode?: 'numeric' | 'text'; required?: boolean;
}) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-slate-400 mb-1.5">{label}</span>
      <input required type={type} value={value} onChange={(e) => onChange(e.target.value)} className="input-field" {...rest} />
      {hint && <span className="block text-xs text-slate-500 mt-1.5">{hint}</span>}
    </label>
  );
}
