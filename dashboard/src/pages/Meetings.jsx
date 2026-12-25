import { useState } from 'react';
import { useApi, useAction } from '../hooks/useApi';
import ErrorBanner from '../components/ErrorBanner';
import { label, safeUrl } from '../utils/format';
import api from '../utils/api';
import { CalendarDays, Video, MapPin, ExternalLink } from 'lucide-react';

const statusBadge = {
  detected: 'badge-yellow', proposed: 'badge-blue', confirmed: 'badge-green',
  rescheduled: 'badge-purple', completed: 'badge-green', cancelled: 'badge-red', no_show: 'badge-red',
};

export default function Meetings() {
  const { busy, run } = useAction();
  const [confirming, setConfirming] = useState(null);
  const { data, loading, error, refetch } = useApi('/meetings?limit=50');
  const meetings = data?.meetings || [];

  const update = async (id, changes, success) => {
    if (await run(id, () => api.put(`/meetings/${id}`, changes), success)) setConfirming(null);
    refetch();
  };
  const handleStatusUpdate = (id, status) => update(id, { status }, `Meeting ${status}`);

  // datetime-local inputs hold local time without a zone
  const startConfirming = (m) => {
    const proposed = new Date(m.confirmed_date || m.proposed_dates?.[0] || NaN);
    const local = Number.isNaN(proposed.getTime()) ? '' : new Date(proposed - proposed.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    setConfirming({ id: m.id, date: local, link: m.meeting_link || '' });
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl font-bold">Meetings</h2>
        <p className="text-sm text-gray-500">{meetings.length} meetings</p>
      </div>
      <ErrorBanner error={error} onRetry={refetch} />

      {loading ? (
        <div className="text-center py-8 text-gray-400">Loading...</div>
      ) : meetings.length === 0 ? (
        <div className="card p-12 text-center">
          <CalendarDays size={48} className="mx-auto text-gray-300 mb-4" />
          <p className="text-gray-500">No meetings scheduled</p>
          <p className="text-sm text-gray-400 mt-1">Meetings are detected from email replies</p>
        </div>
      ) : (
        <div className="grid gap-4">
          {meetings.map(m => (
            <div key={m.id} className="card p-6">
              <div className="flex items-start justify-between">
                <div className="flex items-start gap-4">
                  <div className="p-3 bg-primary-50 dark:bg-primary-900/30 rounded-lg">
                    {m.meeting_type === 'video_call' ? <Video size={24} className="text-primary-600" /> :
                     m.meeting_type === 'in_person' ? <MapPin size={24} className="text-primary-600" /> :
                     <CalendarDays size={24} className="text-primary-600" />}
                  </div>
                  <div>
                    <h3 className="font-semibold">{m.contact_name || 'Unknown Contact'}</h3>
                    <p className="text-sm text-gray-500">{m.company_name || m.lead_company || ''}</p>
                    <p className="text-sm text-gray-500">{m.contact_email}</p>

                    {m.confirmed_date && (
                      <div className="mt-2 flex items-center gap-2 text-sm">
                        <CalendarDays size={14} />
                        <span className="font-medium">{new Date(m.confirmed_date).toLocaleString()}</span>
                        <span className="text-gray-400">your time{m.time_zone && `, client is in ${m.time_zone}`}</span>
                      </div>
                    )}

                    {!m.confirmed_date && m.proposed_dates?.length > 0 && (
                      <p className="mt-2 text-sm">Proposed: {m.proposed_dates.map(d => (Number.isNaN(Date.parse(d)) ? d : new Date(d).toLocaleString())).join(', ')} <span className="text-gray-400">your time{m.time_zone && `, client is in ${m.time_zone}`}</span></p>
                    )}

                    {safeUrl(m.meeting_link) && (
                      <a href={m.meeting_link} target="_blank" rel="noopener noreferrer"
                        className="mt-1 text-sm text-primary-600 flex items-center gap-1">
                        Join Meeting <ExternalLink size={12} />
                      </a>
                    )}

                    {m.notes && <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">{m.notes}</p>}
                  </div>
                </div>

                <div className="flex flex-col items-end gap-2">
                  <span className={`badge ${statusBadge[m.status]}`}>{label(m.status)}</span>
                  <div className="flex gap-1">
                    {['detected', 'proposed', 'rescheduled'].includes(m.status) && (
                      <button onClick={() => startConfirming(m)} className="text-xs text-green-600 hover:underline">Confirm</button>
                    )}
                    {['detected', 'proposed', 'rescheduled', 'confirmed'].includes(m.status) && (
                      <button onClick={() => handleStatusUpdate(m.id, 'cancelled')} className="text-xs text-red-600 hover:underline ml-2">Cancel</button>
                    )}
                    {m.status === 'confirmed' && (
                      <button onClick={() => handleStatusUpdate(m.id, 'completed')} className="text-xs text-blue-600 hover:underline ml-2">Complete</button>
                    )}
                  </div>
                </div>
              </div>
              {confirming?.id === m.id && (
                <form className="flex flex-wrap items-end gap-3 mt-4" onSubmit={e => { e.preventDefault(); update(m.id, { status: 'confirmed', confirmed_date: new Date(confirming.date).toISOString(), ...(confirming.link && { meeting_link: confirming.link }) }, 'Meeting confirmed'); }}>
                  <label className="text-sm">Date and time (your time zone)
                    <input className="input-field" type="datetime-local" required value={confirming.date} onChange={e => setConfirming({ ...confirming, date: e.target.value })} />
                  </label>
                  <label className="text-sm flex-1 min-w-[200px]">Meeting link
                    <input className="input-field" type="url" placeholder="https://" value={confirming.link} onChange={e => setConfirming({ ...confirming, link: e.target.value })} />
                  </label>
                  <button className="btn-primary" disabled={busy !== null}>Confirm meeting</button>
                  <button type="button" className="btn-secondary" onClick={() => setConfirming(null)}>Back</button>
                </form>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
