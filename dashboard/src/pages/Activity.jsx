import { useApi } from '../hooks/useApi';
import ErrorBanner from '../components/ErrorBanner';
import { Activity as ActivityIcon } from 'lucide-react';

export default function Activity() {
  const { data, loading, error, refetch } = useApi('/activity?limit=100');
  const activities = data?.activities || [];

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl font-bold">Activity Log</h2>
        <p className="text-sm text-gray-500">System and user activity history</p>
      </div>

      <ErrorBanner error={error} onRetry={refetch} />
      {loading ? (
        <div className="text-center py-8 text-gray-400">Loading...</div>
      ) : activities.length === 0 ? (
        <div className="card p-12 text-center">
          <ActivityIcon size={48} className="mx-auto text-gray-300 mb-4" />
          <p className="text-gray-500">No activity recorded yet</p>
        </div>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 dark:bg-gray-700/50 text-left">
              <tr>
                <th className="px-4 py-3 font-medium">Action</th>
                <th className="px-4 py-3 font-medium">Entity</th>
                <th className="px-4 py-3 font-medium">User</th>
                <th className="px-4 py-3 font-medium">Details</th>
                <th className="px-4 py-3 font-medium">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {activities.map(a => (
                <tr key={a.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/30">
                  <td className="px-4 py-3 font-medium">{a.action.replace(/_/g, ' ')}</td>
                  <td className="px-4 py-3 text-gray-500">{a.entity_type || '-'}</td>
                  <td className="px-4 py-3 text-gray-500">{a.user_name || 'System'}</td>
                  <td className="px-4 py-3 text-gray-400 text-xs max-w-xs truncate">
                    {a.details ? JSON.stringify(a.details) : '-'}
                  </td>
                  <td className="px-4 py-3 text-gray-400 text-xs whitespace-nowrap">
                    {new Date(a.created_at).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
