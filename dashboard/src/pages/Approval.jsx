import { useState } from 'react';
import { CheckSquare, Pencil, Send, X } from 'lucide-react';
import { useApi, useAction } from '../hooks/useApi';
import api from '../utils/api';
import ErrorBanner from '../components/ErrorBanner';
import AutoMode from '../components/AutoMode';
import { dateTime, label } from '../utils/format';

// Same rule as the server: "[Your Company]" or "{{name}}" means the draft is unfinished.
const PLACEHOLDER = /\[[^\]\n]{2,60}\]|\{\{.*?\}\}/;
const leftover = (c) => `${c.subject || ''} ${c.body || ''}`.match(PLACEHOLDER)?.[0];

export default function Approval() {
  const { data, loading, error, refetch } = useApi('/campaigns/queue/approval');
  const { busy, run } = useAction();
  const [edit, setEdit] = useState(null);
  const items = data?.campaigns || [];

  const act = async (key, request, success) => {
    const result = await run(key, request, success);
    refetch();
    return result;
  };
  const approve = (id) => api.post(`/pipeline/messages/${id}/approve`);
  const save = async (e) => {
    e.preventDefault();
    if (await act('save', () => api.put(`/messages/${edit.id}`, { subject: edit.subject, body: edit.body }), 'Changes saved')) setEdit(null);
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl font-bold">Approval Queue</h2>
        <p className="text-sm text-gray-500">{items.length} awaiting approval. Approved emails go out during working hours, within your limits.</p>
      </div>
      <AutoMode onChange={refetch} />
      <ErrorBanner error={error} onRetry={refetch} />

      {loading && !data ? (
        <div className="text-center py-8 text-gray-400">Loading...</div>
      ) : items.length === 0 ? (
        <div className="card p-12 text-center">
          <CheckSquare size={48} className="mx-auto text-gray-300 mb-4" />
          <p className="text-gray-500">Nothing to approve</p>
          <p className="text-sm text-gray-400 mt-1">Drafted emails appear here. Open a lead to draft one.</p>
        </div>
      ) : items.map(c => (
        <div key={c.message_id || c.id} className="card p-6">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div>
              <h3 className="font-semibold">{c.company_name || 'Unknown company'}</h3>
              <p className="text-sm text-gray-500">To: {c.contact_name ? `${c.contact_name} (${c.contact_email})` : c.contact_email}</p>
              <p className="text-xs text-gray-400 mt-1">{c.email_type ? label(c.email_type) : 'No email yet'}, {dateTime(c.drafted_at || c.created_at)}</p>
            </div>
            {edit?.id !== c.message_id && c.message_id && (
              <div className="flex flex-wrap gap-2">
                <button disabled={busy !== null || !!leftover(c)} title={leftover(c) ? 'Edit the email to remove the placeholder first' : undefined} onClick={() => act(`a${c.message_id}`, () => approve(c.message_id), 'Approved')} className="btn-primary inline-flex items-center gap-1"><CheckSquare size={14} /> Approve</button>
                <button disabled={busy !== null || !!leftover(c)} title={leftover(c) ? 'Edit the email to remove the placeholder first' : undefined} onClick={() => act(`s${c.message_id}`, async () => { await approve(c.message_id); return api.post(`/pipeline/messages/${c.message_id}/send`); }, 'Email sent')} className="btn-secondary inline-flex items-center gap-1"><Send size={14} /> {busy === `s${c.message_id}` ? 'Sending...' : 'Approve and send now'}</button>
                <button disabled={busy !== null} onClick={() => setEdit({ id: c.message_id, subject: c.subject, body: c.body })} className="btn-secondary inline-flex items-center gap-1"><Pencil size={14} /> Edit</button>
                <button disabled={busy !== null} onClick={() => act(`r${c.message_id}`, () => api.post(`/pipeline/messages/${c.message_id}/reject`), 'Rejected')} className="btn-danger inline-flex items-center gap-1"><X size={14} /> Reject</button>
              </div>
            )}
            {!c.message_id && (
              <button disabled={busy !== null} onClick={() => act(`g${c.id}`, () => api.post(`/pipeline/campaigns/${c.id}/draft`), 'Email drafted')} className="btn-primary">
                {busy === `g${c.id}` ? 'Writing...' : 'Write email'}
              </button>
            )}
          </div>

          {edit && edit.id === c.message_id ? (
            <form onSubmit={save} className="space-y-3">
              <input className="input-field" aria-label="Subject" required value={edit.subject} onChange={e => setEdit({ ...edit, subject: e.target.value })} />
              <textarea className="input-field" aria-label="Body" required rows={12} value={edit.body} onChange={e => setEdit({ ...edit, body: e.target.value })} />
              <div className="flex gap-2">
                <button className="btn-primary" disabled={busy !== null}>Save</button>
                <button type="button" className="btn-secondary" onClick={() => setEdit(null)}>Cancel</button>
              </div>
            </form>
          ) : c.subject && (<>
            {leftover(c) && (
              <p className="mb-3 text-sm rounded-lg p-3 bg-yellow-50 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300">
                This draft still contains <strong>{leftover(c)}</strong>. Edit it before approving, or set your company name in Settings &gt; Company so new drafts do not need it.
              </p>
            )}
            <div className="bg-gray-50 dark:bg-gray-700/50 rounded-lg p-4 text-sm">
              <p className="font-medium mb-2">{c.subject}</p>
              <div className="text-gray-600 dark:text-gray-300 whitespace-pre-wrap">{c.body}</div>
            </div>
          </>)}
        </div>
      ))}
    </div>
  );
}
