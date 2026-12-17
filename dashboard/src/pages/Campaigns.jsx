import { useState } from 'react';
import { useApi } from '../hooks/useApi';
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
  const [selected, setSelected] = useState(null);

  const params = new URLSearchParams({ page, limit: 25 });
  if (statusFilter) params.set('status', statusFilter);

  const { data, loading, refetch } = useApi(`/campaigns?${params}`);
  const campaigns = data?.campaigns || [];
  const pagination = data?.pagination || {};

  const { data: detail } = useApi(selected ? `/campaigns/${selected}` : null, { autoFetch: !!selected });

  const handleApprove = async (id) => {
    try {
      await api.put(`/campaigns/${id}/approve`);
      refetch();
    } catch (err) {
      alert(err.message);
    }
  };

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
        </select>
      </div>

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
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-gray-400">No campaigns</td></tr>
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
                      <span className={`badge ${statusBadge[c.status] || 'badge-gray'}`}>{c.status}</span>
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
        </div>

        {/* Detail Panel */}
        <div className="card p-4">
          {detail?.campaign ? (
            <div className="space-y-4">
              <h3 className="font-semibold">{detail.campaign.campaign_name || 'Campaign Detail'}</h3>
              <div className="text-sm space-y-2">
                <p><span className="text-gray-500">Company:</span> {detail.campaign.company_name}</p>
                <p><span className="text-gray-500">Contact:</span> {detail.campaign.contact_name} ({detail.campaign.contact_email})</p>
                <p><span className="text-gray-500">Status:</span> <span className={`badge ${statusBadge[detail.campaign.status]}`}>{detail.campaign.status}</span></p>
              </div>

              {detail.messages?.length > 0 && (
                <div>
                  <h4 className="text-sm font-medium mb-2">Messages</h4>
                  {detail.messages.map(m => (
                    <div key={m.id} className="p-3 bg-gray-50 dark:bg-gray-700/50 rounded-lg mb-2">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-medium">{m.email_type}</span>
                        <span className={`badge text-xs ${statusBadge[m.status]}`}>{m.status}</span>
                      </div>
                      <p className="text-sm font-medium">{m.subject}</p>
                      <p className="text-xs text-gray-500 mt-1 line-clamp-3">{m.body}</p>
                    </div>
                  ))}
                </div>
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
