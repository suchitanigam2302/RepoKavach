import type { ReactNode } from 'react';
import type { Bell } from 'lucide-react';

export function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-medium text-slate-400 mb-1.5">{label}</label>
      {children}
    </div>
  );
}

export function SaveRow({ onSave, disabled }: { onSave: () => void; disabled?: boolean }) {
  return (
    <div className="flex justify-end pt-2 border-t border-white/[0.05]">
      <button className="btn-primary" onClick={onSave} disabled={disabled}>Save Changes</button>
    </div>
  );
}

export function SectionHeader({ icon: Icon, title, desc }: { icon: typeof Bell; title: string; desc: string }) {
  return (
    <div className="flex items-center gap-3 pb-1">
      <Icon className="w-4 h-4 text-blue-400" />
      <div>
        <p className="text-sm font-semibold text-white">{title}</p>
        <p className="text-xs text-slate-500">{desc}</p>
      </div>
    </div>
  );
}
