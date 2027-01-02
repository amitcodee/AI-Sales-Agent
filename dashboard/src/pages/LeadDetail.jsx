import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink, MessageCircle, Play, Search, Users, Star, Trash2 } from 'lucide-react';
import { useApi, useAction } from '../hooks/useApi';
import api from '../utils/api';
import ErrorBanner from '../components/ErrorBanner';
import { dateTime, label, safeUrl } from '../utils/format';

const STATUSES = ['new', 'qualified', 'researched', 'contacted', 'replied', 'meeting_scheduled', 'converted', 'disqualified', 'unsubscribed'];
const contactBadge = { verified: 'badge-green', discovered: 'badge-blue', unsubscribed: 'badge-gray' };

export default function LeadDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data, loading, error, refetch } = useApi(`/leads/${id}`);
  const { busy, run } = useAction();
  const [contact, setContact] = useState({ full_name: '', email: '' });
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (error) return <ErrorBanner error={error} onRetry={refetch} />;
  if (loading && !data) return <div className="text-center py-8 text-gray-400">Loading...</div>;

  const { lead, contacts, research, campaigns } = data;
  const website = safeUrl(lead.website);
  // Steps before a failure are saved, so reload either way.
  const act = async (key, path, success) => {
    const result = await run(key, () => api.post(path), success);
    refetch();
    return result;
  };

  const addContact = async (e) => {
    e.preventDefault();
    if (await run('add', () => api.post('/contacts', { ...contact, lead_id: id }), 'Contact added')) {
      setContact({ full_name: '', email: '' });
      refetch();
    }
  };

  const remove = async () => {
    if (await run('delete', () => api.delete(`/leads/${id}`), 'Lead deleted')) navigate('/leads');
  };

  return (
    <div className="space-y-4">
      <Link to="/leads" className="text-sm text-primary-600 inline-flex items-center gap-1"><ArrowLeft size={14} /> All leads</Link>

      <div className="card p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold">{lead.company_name}</h2>
            {website && (
              <a href={website.href} target="_blank" rel="noopener noreferrer" className="text-sm text-primary-600 inline-flex items-center gap-1">
                {website.hostname} <ExternalLink size={12} />
              </a>
            )}
            {lead.phone && <a href={`tel:${lead.phone.replace(/[^\d+]/g, '')}`} className="text-sm text-primary-600 block">{lead.phone}</a>}
            <p className="text-sm text-gray-500 mt-1">
              {[lead.industry, lead.location_city, lead.location_country, `Score ${lead.qualification_score}`, `Source: ${lead.source}`,
                lead.whatsapp_status === 'sent' && `WhatsApp sent ${dateTime(lead.whatsapp_at)}`, lead.whatsapp_status === 'not_on_whatsapp' && 'Not on WhatsApp'].filter(Boolean).join(' · ')}
            </p>
          </div>
          <select className="input-field w-auto" aria-label="Status" value={lead.status} disabled={busy !== null}
            onChange={async e => { await run('status', () => api.put(`/leads/${id}`, { status: e.target.value }), 'Status updated'); refetch(); }}>
            {STATUSES.map(s => <option key={s} value={s}>{label(s)}</option>)}
          </select>
        </div>

        <div className="flex flex-wrap gap-2 mt-4">
          <button className="btn-primary inline-flex items-center gap-2" disabled={busy !== null}
            onClick={() => act('run', `/pipeline/leads/${id}/run`, r => (r.message ? 'Email drafted. It is waiting in the approval queue.' : `Stopped: ${r.stopped}`))}>
            <Play size={16} /> {busy === 'run' ? 'Working, this can take a few minutes...' : 'Research and draft email'}
          </button>
          <button className="btn-secondary inline-flex items-center gap-2" disabled={busy !== null}
            onClick={() => act('qualify', `/pipeline/leads/${id}/qualify`, r => `Score ${r.score}: ${label(r.verdict)}`)}>
            <Star size={16} /> Score
          </button>
          <button className="btn-secondary inline-flex items-center gap-2" disabled={busy !== null || !lead.website}
            onClick={() => act('research', `/pipeline/leads/${id}/research`, 'Research saved')}>
            <Search size={16} /> {busy === 'research' ? 'Researching...' : 'Research'}
          </button>
          <button className="btn-secondary inline-flex items-center gap-2" disabled={busy !== null || !lead.website}
            onClick={() => act('contacts', `/pipeline/leads/${id}/contacts`, r => `${r.contacts.length} new contacts (${r.found} addresses found)`)}>
            <Users size={16} /> {busy === 'contacts' ? 'Searching...' : 'Find contacts'}
          </button>
          <button className="btn-secondary inline-flex items-center gap-2" disabled={busy !== null || !lead.phone || lead.whatsapp_status === 'sent'}
            title={lead.phone ? 'Sends one message through your OpenWA server' : 'No phone number yet. Research collects it from the website'}
            onClick={() => act('whatsapp', `/pipeline/leads/${id}/whatsapp`, r => (r.sent ? `WhatsApp message sent to ${r.to}` : r.reason))}>
            <MessageCircle size={16} /> {busy === 'whatsapp' ? 'Sending...' : lead.whatsapp_status === 'sent' ? 'WhatsApp sent' : 'Send WhatsApp'}
          </button>
          {confirmDelete ? (
            <>
              <button className="btn-danger" disabled={busy !== null} onClick={remove}>Delete lead and its history</button>
              <button className="btn-secondary" onClick={() => setConfirmDelete(false)}>Keep</button>
            </>
          ) : (
            <button className="btn-secondary inline-flex items-center gap-2" onClick={() => setConfirmDelete(true)}><Trash2 size={16} /> Delete</button>
          )}
        </div>
      </div>

      <div className="card p-6">
        <h3 className="font-semibold mb-3">Contacts</h3>
        <div className="divide-y divide-gray-100 dark:divide-gray-700">
          {contacts.map(c => (
            <div key={c.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium">{c.full_name || c.email}</p>
                <p className="text-xs text-gray-500">{c.email}</p>
              </div>
              <div className="flex items-center gap-3 text-sm">
                <span className={`badge ${contactBadge[c.status] || 'badge-red'}`}>{label(c.status)}</span>
                <button className="text-primary-600 disabled:opacity-50" disabled={busy !== null}
                  onClick={() => act(`v${c.id}`, `/pipeline/contacts/${c.id}/verify`, r => r.verification.error_message || `Confidence ${r.verification.confidence_score}`)}>
                  {busy === `v${c.id}` ? 'Checking...' : 'Verify'}
                </button>
                <button className="text-primary-600 disabled:opacity-50" disabled={busy !== null || !['discovered', 'verified'].includes(c.status)}
                  onClick={() => act(`d${c.id}`, `/pipeline/contacts/${c.id}/draft`, 'Email drafted. It is waiting in the approval queue.')}>
                  {busy === `d${c.id}` ? 'Writing...' : 'Draft email'}
                </button>
              </div>
            </div>
          ))}
          {contacts.length === 0 && <p className="text-sm text-gray-400 py-3">No contacts yet</p>}
        </div>
        <form onSubmit={addContact} className="flex flex-wrap gap-2 mt-3">
          <input className="input-field w-auto flex-1 min-w-[150px]" placeholder="Name" aria-label="Contact name" value={contact.full_name} onChange={e => setContact({ ...contact, full_name: e.target.value })} />
          <input className="input-field w-auto flex-1 min-w-[200px]" type="email" required placeholder="Email" aria-label="Contact email" value={contact.email} onChange={e => setContact({ ...contact, email: e.target.value })} />
          <button className="btn-secondary" disabled={busy !== null}>Add contact</button>
        </form>
      </div>

      {research && (
        <div className="card p-6 text-sm space-y-3">
          <h3 className="font-semibold text-base">Research</h3>
          {research.summary && <p>{research.summary}</p>}
          {[['Pain points', 'pain_points'], ['Opportunities', 'opportunities'], ['Website issues', 'website_issues'], ['Mobile issues', 'mobile_issues'], ['SEO issues', 'seo_issues'], ['Technology', 'tech_stack']]
            .filter(([, key]) => research[key]?.length > 0).map(([title, key]) => (
              <div key={key}>
                <h4 className="font-medium">{title}</h4>
                <ul className="list-disc pl-5 text-gray-600 dark:text-gray-300">{research[key].map((x, i) => <li key={i}>{x}</li>)}</ul>
              </div>
            ))}
          <p className="text-xs text-gray-400">{dateTime(research.researched_at)}{research.ai_model_used && ` · ${research.ai_model_used}`}</p>
        </div>
      )}

      {campaigns.length > 0 && (
        <div className="card p-6">
          <h3 className="font-semibold mb-3">Campaigns</h3>
          {campaigns.map(c => (
            <Link key={c.id} to={`/campaigns?id=${c.id}`} className="flex justify-between py-2 text-sm hover:text-primary-600">
              <span>{c.campaign_name || 'Campaign'}</span>
              <span className="text-gray-500">{label(c.status)}, {c.total_emails_sent} of {c.total_emails_planned} sent</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
