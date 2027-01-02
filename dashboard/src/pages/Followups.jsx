import { Link } from 'react-router-dom';
import { useApi, useAction } from '../hooks/useApi';
import ErrorBanner from '../components/ErrorBanner';
import { label } from '../utils/format';
import api from '../utils/api';
import { Clock, XCircle } from 'lucide-react';

const statusBadge = {
  scheduled: 'badge-blue', generating: 'badge-yellow', ready: 'badge-purple',
  sending: 'badge-purple', sent: 'badge-green', cancelled: 'badge-gray',
  skipped: 'badge-gray', failed: 'badge-red',
};

export default function Followups() {
  const { run } = useAction();
  const { data, loading, error, refetch } = useApi('/followups?limit=100');
  const followups = data?.followups || [];

  const handleCancel = async (id) => {
    await run(id, () => api.put(`/followups/${id}/cancel`, { reason: 'manual_cancel' }), 'Follow-up cancelled');
    refetch();
  };

  const scheduled = followups.filter(f => f.status === 'scheduled');
  const waiting = followups.filter(f => ['generating', 'ready'].includes(f.status));
  const completed = followups.filter(f => ['sent', 'cancelled', 'skipped', 'failed'].includes(f.status));

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl font-bold">Follow-ups</h2>
        <p className="text-sm text-gray-500">{scheduled.length} scheduled, {completed.length} finished</p>
      </div>
      <ErrorBanner error={error} onRetry={refetch} />
      {waiting.length > 0 && <Link to="/approval" className="card p-4 block text-sm text-primary-600">{waiting.length} drafted and awaiting approval or sending</Link>}

      {loading ? (
        <div className="text-center py-8 text-gray-400">Loading...</div>
      ) : followups.length === 0 ? (
        <div className="card p-12 text-center">
          <Clock size={48} className="mx-auto text-gray-300 mb-4" />
          <p className="text-gray-500">No follow-ups scheduled</p>
        </div>
      ) : (
        <>
          {scheduled.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold mb-3 text-gray-500 uppercase">Upcoming</h3>
              <div className="space-y-2">
                {scheduled.map(f => (
                  <div key={f.id} className="card p-4 flex items-center justify-between">
                    <div className="flex items-center gap-4">
                      <Clock size={18} className="text-blue-500" />
                      <div>
                        <p className="font-medium text-sm">{f.contact_name || f.contact_email} - {f.company_name}</p>
                        <p className="text-xs text-gray-500">{label(f.email_type)}, scheduled for {new Date(f.scheduled_date).toLocaleString()}</p>
                      </div>
                    </div>
                    <button onClick={() => handleCancel(f.id)} className="text-red-500 hover:text-red-700 p-1" title="Cancel follow-up">
                      <XCircle size={18} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {completed.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold mb-3 text-gray-500 uppercase">History</h3>
              <div className="card overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 dark:bg-gray-700/50 text-left">
                    <tr>
                      <th className="px-4 py-3 font-medium">Contact</th>
                      <th className="px-4 py-3 font-medium">Type</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                    {completed.map(f => (
                      <tr key={f.id}>
                        <td className="px-4 py-3">{f.contact_name || f.contact_email}</td>
                        <td className="px-4 py-3">{label(f.email_type)}</td>
                        <td className="px-4 py-3"><span className={`badge ${statusBadge[f.status]}`}>{label(f.status)}</span></td>
                        <td className="px-4 py-3 text-gray-400 text-xs">{new Date(f.scheduled_date).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
