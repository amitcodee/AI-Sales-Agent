import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useApi, useAction } from '../hooks/useApi';
import ErrorBanner from '../components/ErrorBanner';
import { dateTime, label } from '../utils/format';
import api from '../utils/api';
import { Mail, ChevronLeft, ChevronRight } from 'lucide-react';

const statusBadge = {
  draft: 'badge-gray', pending_approval: 'badge-yellow', approved: 'badge-blue',
  sending: 'badge-purple', sent: 'badge-green', delivered: 'badge-green',
  replied: 'badge-green', bounced: 'badge-red', failed: 'badge-red',
  cancelled: 'badge-gray', paused: 'badge-yellow',
};

export default function Campaigns() {
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [searchParams, setSearchParams] = useSearchParams();
  const selected = searchParams.get('id');
  const setSelected = (id) => setSearchParams({ id }, { replace: true });
  const { busy, run } = useAction();

  const params = new URLSearchParams({ page, limit: 25 });
  if (statusFilter) params.set('status', statusFilter);

  const { data, loading, error, refetch } = useApi(`/campaigns?${params}`);
  const campaigns = data?.campaigns || [];
  const pagination = data?.pagination || {};

  const { data: detail, refetch: refetchDetail } = useApi(selected ? `/campaigns/${selected}` : null);

  const act = async (key, request, success) => {
    await run(key, request, success);
    refetch();
    refetchDetail();
  };
  const handleApprove = (id) => act(id, () => api.put(`/campaigns/${id}/approve`), 'Approved');

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">Campaigns</h2>
          <p className="text-sm text-gray-500">{pagination.total || 0} campaigns</p>
        </div>
      </div>

      <div className="flex gap-3">
        <select className="input-field w-auto" value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setPage(1); }}>
          <option value="">All Statuses</option>
          <option value="draft">Draft</option>
          <option value="pending_approval">Pending Approval</option>
          <option value="approved">Approved</option>
          <option value="sent">Sent</option>
          <option value="replied">Replied</option>
          <option value="bounced">Bounced</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>

      <ErrorBanner error={error} onRetry={refetch} />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Campaign List */}
        <div className="lg:col-span-2 card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-700/50 text-left">
                <tr>
                  <th className="px-4 py-3 font-medium">Campaign</th>
                  <th className="px-4 py-3 font-medium">Contact</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Sent</th>
                  <th className="px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {loading ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-gray-400">Loading...</td></tr>
                ) : campaigns.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-gray-400">No campaigns. Open a lead to draft an email.</td></tr>
                ) : campaigns.map(c => (
                  <tr key={c.id} className={`hover:bg-gray-50 dark:hover:bg-gray-700/30 cursor-pointer ${selected === c.id ? 'bg-primary-50 dark:bg-primary-900/20' : ''}`}
                      onClick={() => setSelected(c.id)}>
                    <td className="px-4 py-3">
                      <div className="font-medium">{c.campaign_name || c.company_name || 'Unnamed'}</div>
                      <div className="text-xs text-gray-400">{c.service_template || 'General'}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div>{c.contact_name || '-'}</div>
                      <div className="text-xs text-gray-400">{c.contact_email}</div>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`badge ${statusBadge[c.status] || 'badge-gray'}`}>{label(c.status)}</span>
                    </td>
                    <td className="px-4 py-3 text-gray-500">{c.total_emails_sent}/{c.total_emails_planned}</td>
                    <td className="px-4 py-3">
                      {['draft', 'pending_approval'].includes(c.status) && (
                        <button onClick={(e) => { e.stopPropagation(); handleApprove(c.id); }} className="text-xs text-primary-600 hover:underline">
                          Approve
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pagination.totalPages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 dark:border-gray-700">
              <span className="text-sm text-gray-500">Page {page} of {pagination.totalPages}</span>
              <div className="flex gap-2">
                <button aria-label="Previous page" onClick={() => setPage(p => p - 1)} disabled={page <= 1} className="btn-secondary py-1 px-2"><ChevronLeft size={16} /></button>
                <button aria-label="Next page" onClick={() => setPage(p => p + 1)} disabled={page >= pagination.totalPages} className="btn-secondary py-1 px-2"><ChevronRight size={16} /></button>
              </div>
            </div>
          )}
        </div>

        {/* Detail Panel */}
        <div className="card p-4">
          {detail?.campaign ? (
            <div className="space-y-4">
              <h3 className="font-semibold">{detail.campaign.campaign_name || 'Campaign Detail'}</h3>
              <div className="text-sm space-y-2">
                <p><span className="text-gray-500">Company:</span> {detail.campaign.company_name}</p>
                <p><span className="text-gray-500">Contact:</span> {detail.campaign.contact_name} ({detail.campaign.contact_email})</p>
                <p><span className="text-gray-500">Status:</span> <span className={`badge ${statusBadge[detail.campaign.status]}`}>{label(detail.campaign.status)}</span></p>
              </div>

              {detail.messages?.length > 0 && (
                <div>
                  <h4 className="text-sm font-medium mb-2">Messages</h4>
                  {detail.messages.map(m => (
                    <div key={m.id} className="p-3 bg-gray-50 dark:bg-gray-700/50 rounded-lg mb-2">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-medium">{label(m.email_type)}</span>
                        <span className={`badge text-xs ${statusBadge[m.status]}`}>{label(m.status)}</span>
                      </div>
                      <p className="text-sm font-medium">{m.subject}</p>
                      <p className="text-xs text-gray-500 mt-1 whitespace-pre-wrap max-h-48 overflow-y-auto">{m.body}</p>
                      {m.sent_at && <p className="text-xs text-gray-400 mt-2">Sent {dateTime(m.sent_at)}</p>}
                      {m.error_message && <p className="text-xs text-red-600 mt-2">{m.error_message}</p>}
                      <div className="flex gap-3 mt-2 text-xs">
                        {m.status === 'approved' && (
                          <button disabled={busy !== null} className="text-primary-600 hover:underline" onClick={() => act(m.id, () => api.post(`/pipeline/messages/${m.id}/send`), 'Email sent')}>
                            {busy === m.id ? 'Sending...' : 'Send now'}
                          </button>
                        )}
                        {m.status === 'failed' && (
                          <button disabled={busy !== null} className="text-primary-600 hover:underline" onClick={() => act(m.id, () => api.post(`/pipeline/messages/${m.id}/approve`), 'Queued again')}>Try again</button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {detail.followups?.length > 0 && (
                <div className="text-xs space-y-1">
                  <h4 className="text-sm font-medium">Follow-ups</h4>
                  {detail.followups.map(f => <p key={f.id}>{label(f.email_type)}: {label(f.status)}{f.status === 'scheduled' && `, ${dateTime(f.scheduled_date)}`}{f.cancel_reason && ` (${label(f.cancel_reason).toLowerCase()})`}</p>)}
                </div>
              )}

              {!['cancelled', 'replied', 'bounced'].includes(detail.campaign.status) && (
                <button className="btn-secondary" disabled={busy !== null} onClick={() => act('cancel', () => api.put(`/campaigns/${selected}/cancel`), 'Campaign cancelled')}>Cancel campaign</button>
              )}
            </div>
          ) : (
            <div className="text-center py-8">
              <Mail size={32} className="mx-auto text-gray-300 mb-2" />
              <p className="text-sm text-gray-400">Select a campaign to view details</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
