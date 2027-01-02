import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi, useAction } from '../hooks/useApi';
import api from '../utils/api';
import ErrorBanner from '../components/ErrorBanner';
import LeadImport from '../components/LeadImport';
import { downloadCsv } from '../utils/spreadsheet';
import { label, safeUrl } from '../utils/format';
import { Search, Plus, Upload, Download, ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';

const statusBadge = {
  new: 'badge-blue', qualified: 'badge-purple', researched: 'badge-yellow',
  contacted: 'badge-gray', replied: 'badge-green', meeting_scheduled: 'badge-green',
  converted: 'badge-green', disqualified: 'badge-red', unsubscribed: 'badge-red',
};

export default function Leads() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);

  const params = new URLSearchParams({ page, limit: 25 });
  if (search) params.set('search', search);
  if (statusFilter) params.set('status', statusFilter);

  const { busy, run } = useAction();
  const { data, loading, error, refetch } = useApi(`/leads?${params}`);

  const [form, setForm] = useState({ company_name: '', website: '', industry: '', location_country: '', location_city: '', source: 'manual_entry' });

  const handleCreate = async (e) => {
    e.preventDefault();
    if (await run('create', () => api.post('/leads', form), 'Lead added')) {
      setShowCreate(false);
      setForm({ company_name: '', website: '', industry: '', location_country: '', location_city: '', source: 'manual_entry' });
      refetch();
    }
  };

  // Exports every lead that matches the search and status, not just this page.
  const exportLeads = async () => {
    const query = new URLSearchParams(params);
    query.set('limit', 100);
    const all = new Map();
    for (let p = 1, last = 1; p <= last; p++) {
      query.set('page', p);
      const part = await api.get(`/leads?${query}`);
      last = part.pagination.totalPages;
      part.leads.forEach(lead => all.set(lead.id, lead));
    }
    const fields = ['company_name', 'website', 'phone', 'industry', 'location_city', 'location_country', 'status', 'qualification_score', 'source', 'contact_count', 'created_at', 'notes'];
    await downloadCsv('leads.csv', fields.map(label), [...all.values()].map(lead => fields.map(f => lead[f] ?? '')));
    return all.size;
  };

  const leads = data?.leads || [];
  const pagination = data?.pagination || {};

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold">Leads</h2>
          <p className="text-sm text-gray-500">
            {pagination.total || 0} total leads
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => run('export', exportLeads, count => `${count} leads exported`)} disabled={busy !== null || !pagination.total} className="btn-secondary flex items-center gap-2 disabled:opacity-50">
            <Download size={16} /> {busy === 'export' ? 'Exporting...' : 'Export'}
          </button>
          <button onClick={() => { setShowImport(true); setShowCreate(false); }} disabled={showImport} className="btn-secondary flex items-center gap-2 disabled:opacity-50">
            <Upload size={16} /> Import CSV / Excel
          </button>
          <button onClick={() => { setShowCreate(!showCreate); }} className="btn-primary flex items-center gap-2">
            <Plus size={16} /> Add Lead
          </button>
        </div>
      </div>

      {showImport && <LeadImport onClose={() => setShowImport(false)} onImported={() => { setPage(1); refetch(); }} />}

      {/* Create Form */}
      {showCreate && (
        <form onSubmit={handleCreate} className="card p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
          <input className="input-field" placeholder="Company Name *" value={form.company_name} onChange={e => setForm({...form, company_name: e.target.value})} required />
          <input className="input-field" placeholder="Website" value={form.website} onChange={e => setForm({...form, website: e.target.value})} />
          <input className="input-field" placeholder="Industry" value={form.industry} onChange={e => setForm({...form, industry: e.target.value})} />
          <input className="input-field" placeholder="Country" value={form.location_country} onChange={e => setForm({...form, location_country: e.target.value})} />
          <input className="input-field" placeholder="City" value={form.location_city} onChange={e => setForm({...form, location_city: e.target.value})} />
          <div className="flex gap-2">
            <button type="submit" disabled={busy !== null} className="btn-primary">Save</button>
            <button type="button" onClick={() => setShowCreate(false)} className="btn-secondary">Cancel</button>
          </div>
        </form>
      )}

      <ErrorBanner error={error} onRetry={refetch} />

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            className="input-field pl-9"
            placeholder="Search leads..."
            value={search}
            onChange={e => { setSearch(e.target.value); setPage(1); }}
          />
        </div>
        <select
          className="input-field w-auto"
          value={statusFilter}
          onChange={e => { setStatusFilter(e.target.value); setPage(1); }}
        >
          <option value="">All Statuses</option>
          <option value="new">New</option>
          <option value="qualified">Qualified</option>
          <option value="researched">Researched</option>
          <option value="contacted">Contacted</option>
          <option value="replied">Replied</option>
          <option value="meeting_scheduled">Meeting Scheduled</option>
          <option value="converted">Converted</option>
          <option value="disqualified">Disqualified</option>
          <option value="unsubscribed">Unsubscribed</option>
        </select>
      </div>

      {/* Table */}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 dark:bg-gray-700/50 text-left">
              <tr>
                <th className="px-4 py-3 font-medium">Company</th>
                <th className="px-4 py-3 font-medium">Phone</th>
                <th className="px-4 py-3 font-medium">Industry</th>
                <th className="px-4 py-3 font-medium">Location</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Score</th>
                <th className="px-4 py-3 font-medium">Source</th>
                <th className="px-4 py-3 font-medium">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {loading ? (
                <tr><td colSpan={8} className="px-4 py-8 text-center text-gray-400">Loading...</td></tr>
              ) : leads.length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-8 text-center text-gray-400">No leads found</td></tr>
              ) : leads.map(lead => (
                <tr key={lead.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/30">
                  <td className="px-4 py-3">
                    <Link to={`/leads/${lead.id}`} className="font-medium hover:text-primary-600">{lead.company_name}</Link>
                    {safeUrl(lead.website) && (
                      <a href={safeUrl(lead.website).href} target="_blank" rel="noopener noreferrer" className="text-xs text-primary-600 flex items-center gap-1">
                        {safeUrl(lead.website).hostname} <ExternalLink size={10} />
                      </a>
                    )}
                  </td>
                  <td className="px-4 py-3 text-gray-600 dark:text-gray-300 whitespace-nowrap">{lead.phone || '-'}</td>
                  <td className="px-4 py-3 text-gray-600 dark:text-gray-300">{lead.industry || '-'}</td>
                  <td className="px-4 py-3 text-gray-600 dark:text-gray-300">
                    {[lead.location_city, lead.location_country].filter(Boolean).join(', ') || '-'}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`badge ${statusBadge[lead.status] || 'badge-gray'}`}>
                      {label(lead.status)}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`font-medium ${lead.qualification_score >= 70 ? 'text-green-600' : lead.qualification_score >= 40 ? 'text-yellow-600' : 'text-gray-400'}`}>
                      {lead.qualification_score}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-500 text-xs">{lead.source}</td>
                  <td className="px-4 py-3 text-gray-400 text-xs">{new Date(lead.created_at).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {pagination.totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 dark:border-gray-700">
            <span className="text-sm text-gray-500">
              Page {pagination.page} of {pagination.totalPages}
            </span>
            <div className="flex gap-2">
              <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1} className="btn-secondary py-1 px-2">
                <ChevronLeft size={16} />
              </button>
              <button onClick={() => setPage(p => p + 1)} disabled={page >= pagination.totalPages} className="btn-secondary py-1 px-2">
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
