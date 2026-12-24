import { useState } from 'react';
import { CheckCircle2, EyeOff, Send, ShieldCheck, XCircle } from 'lucide-react';
import { DeadlineBadges, DeadlineText, ReminderHistory } from '@/components/common/Approval';
import { useAccount, useCanEdit } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import type { Finding } from '@/data/types';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useAction } from '@/lib/useAction';

const actionText = { submitted: 'requested approval', approved: 'approved', rejected: 'rejected', withdrawn: 'withdrew the evidence', reopened: 'reopened' } as const;
const heading = 'text-xs font-semibold text-slate-400 uppercase tracking-wider';

/** Evidence, review and history of closing one finding. The server decides who may do what. */
export function ClosurePanel({ finding, onChanged }: { finding: Finding; onChanged: (finding: Finding) => void | Promise<void> }) {
  const { timezone } = useAccount().preferences;
  const canEdit = useCanEdit();
  const { toast } = useToast();
  const { busy, act } = useAction();
  const [form, setForm] = useState<'fixed' | 'false-positive' | null>(null);
  const [evidence, setEvidence] = useState({ description: '', commit: '', details: '' });
  const [comment, setComment] = useState('');
  const { closure, history, status } = finding.remediation;
  const review = finding.review;
  const canSubmit = canEdit && (status === 'unresolved' || status === 'in-progress' || status === 'rejected');
  const rejection = status === 'rejected' ? [...history].reverse().find((h) => h.action === 'rejected') : undefined;

  const submit = () => act(async () => {
    const { description, details, commit } = evidence;
    const { data } = await api.post<Finding>(`/findings/${finding.id}/closure`, { kind: form, description, details, ...(form === 'fixed' && { commit }) });
    toast('success', 'Sent for approval', finding.title);
    setForm(null);
    setEvidence({ description: '', commit: '', details: '' });
    await onChanged(data);
  });
  const decide = (approve: boolean) => act(async () => {
    const { data } = await api.post<Finding>(`/findings/${finding.id}/closure/decision`, { approve, comment, submittedAt: closure?.submittedAt });
    toast(approve ? 'success' : 'info', approve ? 'Closure approved' : 'Returned to the developer', finding.title);
    setComment('');
    await onChanged(data);
  });

  if (!finding.mandatory && !closure && !history.length && !form) {
    return canSubmit ? <button className="btn-secondary !py-2 text-xs" onClick={() => setForm('fixed')}><Send className="w-3.5 h-3.5" /> Submit Closure Evidence</button> : null;
  }
  return (
    <section className="space-y-4 rounded-lg bg-white/[0.02] border border-white/[0.06] p-4">
      <div>
        <h4 className={`${heading} flex items-center gap-2`}><ShieldCheck className="w-3.5 h-3.5" /> Closure and N+2 approval</h4>
        {finding.mandatory && status !== 'approved' && status !== 'resolved' && (
          <p className="text-xs text-slate-500 mt-1.5">
            Production stays blocked until this fix is approved.{finding.status === 'resolved' && status !== 'pending-approval' && ' The latest scan no longer finds it; the evidence is still missing.'}
          </p>
        )}
      </div>

      {rejection && (
        <p role="alert" className="text-sm text-slate-300 px-3.5 py-3 rounded-lg bg-red-500/10 border border-red-500/30 break-words">
          <span className="font-medium text-red-400">Rejected by {rejection.actor}:</span> {rejection.comment}
        </p>
      )}

      {closure && (status === 'pending-approval' || status === 'approved') && (
        <dl className="space-y-2.5 text-sm">
          <Item label={closure.kind === 'fixed' ? 'Fix description' : 'Why this is a false positive'} value={closure.description} />
          {closure.commit && <Item label="Commit" value={closure.commit} mono />}
          {closure.details && <Item label="Supporting details" value={closure.details} />}
          <Item label="Submitted" value={`${closure.submittedBy}, ${formatDate(closure.submittedAt, timezone)}`} />
          {review && closure.kind === 'fixed' && (
            <div className={`text-xs ${review.verified ? 'text-emerald-400' : 'text-yellow-400'}`}>
              {review.verified ? `Verified: ${review.verifiedBy} scanned this commit and no longer finds the problem.` : 'Not verified yet: no finished scan of this commit shows that the problem is gone.'}
            </div>
          )}
        </dl>
      )}

      {review?.deadline && <div className="flex flex-wrap items-center gap-2"><DeadlineText deadline={review.deadline} /><DeadlineBadges deadline={review.deadline} /></div>}
      {review && !review.canReview && (
        <p className="text-xs text-slate-500">
          {review.asked.length ? `Waiting for ${review.level === 'Admin' ? 'an admin' : `an ${review.level} approver`}: ${review.asked.join(', ')}.` : 'Nobody can approve this yet. Add another admin or a reporting line on the Team page.'}
        </p>
      )}
      {review?.canReview && (
        <div className="space-y-3">
          <label className="block text-xs font-medium text-slate-400">
            Comment (required to reject)
            <textarea maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} className="input-field min-h-[64px] resize-none mt-1.5" />
          </label>
          <div className="flex flex-wrap gap-3">
            <button className="btn-primary !py-2 text-xs" disabled={busy || !review.verified} onClick={() => decide(true)}><CheckCircle2 className="w-3.5 h-3.5" /> Approve Closure</button>
            <button className="btn-secondary !py-2 text-xs" disabled={busy || comment.trim().length < 3} onClick={() => decide(false)}><XCircle className="w-3.5 h-3.5" /> Reject</button>
          </div>
        </div>
      )}

      {canSubmit && (form === null ? (
        <div className="flex flex-wrap gap-3">
          <button className="btn-primary !py-2 text-xs" onClick={() => setForm('fixed')}><Send className="w-3.5 h-3.5" /> Submit Closure Evidence</button>
          {finding.mandatory && <button className="btn-secondary !py-2 text-xs" onClick={() => setForm('false-positive')}><EyeOff className="w-3.5 h-3.5" /> Report False Positive</button>}
        </div>
      ) : (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <label className="block text-xs font-medium text-slate-400">
            {form === 'fixed' ? 'How was it fixed?' : 'Why is this a false positive?'}
            <textarea autoFocus required minLength={10} maxLength={2000} value={evidence.description} onChange={(e) => setEvidence({ ...evidence, description: e.target.value })} className="input-field min-h-[72px] resize-none mt-1.5" />
          </label>
          {form === 'fixed' && (
            <label className="block text-xs font-medium text-slate-400">
              Commit ID
              <input required pattern="[0-9a-fA-F]{7,40}" title="7 to 40 letters a-f and digits" value={evidence.commit} onChange={(e) => setEvidence({ ...evidence, commit: e.target.value.trim() })} className="input-field font-mono mt-1.5" />
            </label>
          )}
          <label className="block text-xs font-medium text-slate-400">
            Supporting details (optional)
            <textarea maxLength={5000} value={evidence.details} onChange={(e) => setEvidence({ ...evidence, details: e.target.value })} className="input-field min-h-[64px] resize-none mt-1.5" placeholder="Test results, pull request link, review notes" />
          </label>
          <div className="flex gap-3">
            <button className="btn-primary !py-2 text-xs" disabled={busy}><Send className="w-3.5 h-3.5" /> Request Approval</button>
            <button type="button" className="btn-secondary !py-2 text-xs" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      ))}

      {history.length > 0 && (
        <div>
          <h4 className={`${heading} mb-2`}>History</h4>
          <ul className="space-y-2 text-xs">
            {[...history].reverse().map((h, i) => (
              <li key={history.length - i} className="text-slate-400 break-words">
                <span className="text-slate-500">{formatDate(h.at, timezone)}</span> · <span className="font-medium text-slate-200">{h.actor}</span> {actionText[h.action]}
                {h.commit && <span className="font-mono"> ({h.commit.slice(0, 7)})</span>}{h.comment && `: ${h.comment}`}
              </li>
            ))}
          </ul>
        </div>
      )}
      <ReminderHistory reminders={finding.reminders ?? []} />
    </section>
  );
}

function Item({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className={`text-slate-300 whitespace-pre-line break-words ${mono ? 'font-mono text-xs' : ''}`}>{value}</dd>
    </div>
  );
}
