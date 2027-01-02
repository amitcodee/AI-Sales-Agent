import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import ErrorBanner from '../components/ErrorBanner';
import { label } from '../utils/format';
import { Search, ChevronLeft, ChevronRight, ShieldCheck, ShieldAlert } from 'lucide-react';

export default function Contacts() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const params = new URLSearchParams({ page, limit: 25 });
  if (search) params.set('search', search);
  if (statusFilter) params.set('status', statusFilter);

  const { data, loading, error, refetch } = useApi(`/contacts?${params}`);
  const contacts = data?.contacts || [];
  const pagination = data?.pagination || {};

  const statusBadge = {
    discovered: 'badge-blue', verified: 'badge-green', invalid: 'badge-red',
    bounced: 'badge-red', unsubscribed: 'badge-gray', suppressed: 'badge-red',
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl font-bold">Contacts</h2>
        <p className="text-sm text-gray-500">{pagination.total || 0} total contacts</p>
      </div>

      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input className="input-field pl-9" placeholder="Search contacts..." value={search}
            onChange={e => { setSearch(e.target.value); setPage(1); }} />
        </div>
        <select className="input-field w-auto" value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setPage(1); }}>
          <option value="">All Statuses</option>
          <option value="discovered">Discovered</option>
          <option value="verified">Verified</option>
          <option value="invalid">Invalid</option>
          <option value="bounced">Bounced</option>
          <option value="unsubscribed">Unsubscribed</option>
        </select>
      </div>

      <ErrorBanner error={error} onRetry={refetch} />
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 dark:bg-gray-700/50 text-left">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Email</th>
                <th className="px-4 py-3 font-medium">Company</th>
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Source</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {loading ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-400">Loading...</td></tr>
              ) : contacts.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-400">No contacts found</td></tr>
              ) : contacts.map(c => (
                <tr key={c.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/30">
                  <td className="px-4 py-3 font-medium">{c.full_name || `${c.first_name || ''} ${c.last_name || ''}`.trim() || '-'}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      {c.status === 'verified' ? <ShieldCheck size={14} className="text-green-500" /> : <ShieldAlert size={14} className="text-gray-400" />}
                      {c.email}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-gray-600 dark:text-gray-300"><Link to={`/leads/${c.lead_id}`} className="hover:text-primary-600">{c.company_name || '-'}</Link></td>
                  <td className="px-4 py-3 text-gray-500">{c.designation || c.role || '-'}</td>
                  <td className="px-4 py-3"><span className={`badge ${statusBadge[c.status] || 'badge-gray'}`}>{label(c.status)}</span></td>
                  <td className="px-4 py-3 text-gray-500 text-xs">{c.source || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {pagination.totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 dark:border-gray-700">
            <span className="text-sm text-gray-500">Page {pagination.page} of {pagination.totalPages}</span>
            <div className="flex gap-2">
              <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1} className="btn-secondary py-1 px-2"><ChevronLeft size={16} /></button>
              <button onClick={() => setPage(p => p + 1)} disabled={page >= pagination.totalPages} className="btn-secondary py-1 px-2"><ChevronRight size={16} /></button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
