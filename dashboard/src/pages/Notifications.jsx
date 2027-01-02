import { Bell } from 'lucide-react';
import { useApi } from '../hooks/useApi';
import ErrorBanner from '../components/ErrorBanner';
import { dateTime, label } from '../utils/format';

const badge = { sent: 'badge-green', failed: 'badge-red', skipped: 'badge-gray', pending: 'badge-yellow' };

export default function Notifications() {
  const { data, loading, error, refetch } = useApi('/notifications?limit=100');
  const items = data?.notifications || [];

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl font-bold">Notifications</h2>
        <p className="text-sm text-gray-500">Alerts emailed to the admin addresses</p>
      </div>
      <ErrorBanner error={error} onRetry={refetch} />
      {loading && !data ? <div className="text-center py-8 text-gray-400">Loading...</div> : items.length === 0 ? (
        <div className="card p-12 text-center">
          <Bell size={48} className="mx-auto text-gray-300 mb-4" />
          <p className="text-gray-500">No notifications yet</p>
        </div>
      ) : items.map(n => (
        <details key={n.id} className="card p-4">
          <summary className="cursor-pointer flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium">{n.title}</span>
            <span className="flex items-center gap-3 text-xs text-gray-400">
              {dateTime(n.created_at)}
              <span className={`badge ${badge[n.delivery_status]}`}>{label(n.delivery_status)}</span>
            </span>
          </summary>
          <p className="text-sm whitespace-pre-wrap text-gray-600 dark:text-gray-300 mt-3">{n.body}</p>
          {n.error_message && <p className="text-xs text-red-600 mt-2">{n.error_message}</p>}
        </details>
      ))}
    </div>
  );
}
