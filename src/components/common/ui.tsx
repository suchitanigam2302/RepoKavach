import { createPortal } from 'react-dom';
import { useEffect, useRef, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { motion } from 'framer-motion';
import { panelAt } from '@/components/layout/nav';
import { X, Loader2 } from 'lucide-react';

export function PageHeader({
  title, subtitle, actions, breadcrumb,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  breadcrumb?: string[];
}) {
  const panel = panelAt(useLocation().pathname); // the first crumb is where the page is open, because some pages exist in two panels
  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
      <div>
        {breadcrumb && (
          <p className="text-xs text-slate-500 mb-1.5 flex items-center gap-1.5">
            {breadcrumb.map((crumb, i) => (
              <span key={i} className="flex items-center gap-1.5">
                {i > 0 && <span className="text-slate-600">/</span>}
                <span className={i === breadcrumb.length - 1 ? 'text-slate-400' : ''}>{i === 0 ? panel.name : crumb}</span>
              </span>
            ))}
          </p>
        )}
        <h1 className="text-2xl font-bold text-white tracking-tight">{title}</h1>
        {subtitle && <p className="text-sm text-slate-400 mt-1 max-w-2xl">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-3 shrink-0">{actions}</div>}
    </div>
  );
}

export function StatusBadge({ meta, label }: { meta: { label: string; text: string; bg: string; border: string; dot: string }; label?: string }) {
  return (
    <span className={`badge ${meta.bg} ${meta.border} ${meta.text}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${meta.dot} ${meta.dot === 'bg-blue-400' ? 'animate-pulse' : ''}`} />
      {label ?? meta.label}
    </span>
  );
}

export function EmptyState({
  icon: Icon, title, description, action,
}: {
  icon: typeof X;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-16 px-6 text-center">
      <div className="w-14 h-14 rounded-full bg-surface-800 flex items-center justify-center border border-white/[0.06] mb-4">
        <Icon className="w-6 h-6 text-slate-500" />
      </div>
      <h3 className="text-base font-semibold text-white">{title}</h3>
      <p className="text-sm text-slate-400 mt-1.5 max-w-sm">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function SkeletonRows({ rows = 5, cols = 4 }: { rows?: number; cols?: number }) {
  return (
    <div className="divide-y divide-white/[0.04]">
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="flex items-center gap-4 px-4 py-4">
          {Array.from({ length: cols }).map((_, c) => (
            <div
              key={c}
              className="h-4 rounded bg-gradient-to-r from-surface-800 via-surface-700 to-surface-800 bg-[length:200%_100%] animate-shimmer"
              style={{ width: c === 0 ? '28%' : '18%' }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

export function Spinner({ className = 'w-4 h-4' }: { className?: string }) {
  return <Loader2 className={`animate-spin ${className}`} />;
}

export function Modal({
  open, onClose, title, children, footer, width = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  if (!open) return null;
  // At the end of the page: inside a blurred panel it would be cut off at the panel's edge.
  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.18 }}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`relative ${width} w-full max-h-full overflow-y-auto glass-panel border-white/[0.1] bg-surface-850/95 p-6`}
      >
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-semibold text-white">{title}</h2>
          <button onClick={onClose} className="text-slate-500 hover:text-white transition-colors" aria-label="Close dialog">
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
        {footer && <div className="flex justify-end gap-3 mt-6">{footer}</div>}
      </motion.div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  open, onClose, onConfirm, title, message, confirmLabel = 'Confirm', danger = true,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      width="max-w-md"
      footer={
        <>
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className={danger ? 'btn-danger' : 'btn-primary'} onClick={onConfirm}>{confirmLabel}</button>
        </>
      }
    >
      <p className="text-sm text-slate-400">{message}</p>
    </Modal>
  );
}

export function Tabs({
  tabs, active, onChange,
}: {
  tabs: { id: string; label: string; count?: number }[];
  active: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="flex items-center gap-1 border-b border-white/[0.06] overflow-x-auto">
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={`relative px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
            active === t.id ? 'text-white' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          {t.label}
          {typeof t.count === 'number' && (
            <span className="ml-1.5 text-xs text-slate-500">{t.count}</span>
          )}
          {active === t.id && (
            <motion.span
              layoutId="tab-underline"
              className="absolute inset-x-2 -bottom-px h-0.5 bg-blue-500 rounded-full"
            />
          )}
        </button>
      ))}
    </div>
  );
}
