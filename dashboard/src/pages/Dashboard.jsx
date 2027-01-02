import { useApi } from '../hooks/useApi';
import ErrorBanner from '../components/ErrorBanner';
import AutoMode from '../components/AutoMode';
import StatsCards from '../components/StatsCards';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';

const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#6366f1', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316'];

const statusLabels = {
  new: 'New', qualified: 'Qualified', researched: 'Researched', contacted: 'Contacted',
  replied: 'Replied', meeting_scheduled: 'Meeting', converted: 'Converted',
  disqualified: 'Disqualified', unsubscribed: 'Unsubscribed',
};

export default function Dashboard() {
  const { data: overview, loading: loadingOverview, error, refetch } = useApi('/analytics/overview');
  const { data: pipeline } = useApi('/analytics/pipeline');
  const { data: daily } = useApi('/analytics/daily?days=14');
  const { data: activity } = useApi('/analytics/recent-activity');

  if (loadingOverview) {
    return <div className="flex items-center justify-center h-64 text-gray-500">Loading dashboard...</div>;
  }

  const pipelineData = (pipeline?.pipeline || []).map(p => ({
    name: statusLabels[p.status] || p.status,
    value: parseInt(p.count),
  }));

  const dailyData = (daily?.daily || []).map(d => ({
    date: new Date(d.date).toLocaleDateString('en', { month: 'short', day: 'numeric' }),
    leads: parseInt(d.new_leads),
    sent: parseInt(d.emails_sent),
    replies: parseInt(d.replies_received),
  }));

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold">Dashboard</h2>
        <p className="text-gray-500 dark:text-gray-400 text-sm mt-1">Sales pipeline overview</p>
      </div>

      <ErrorBanner error={error} onRetry={refetch} />
      <AutoMode />
      <StatsCards stats={overview?.stats} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Daily Activity Chart */}
        <div className="card p-6">
          <h3 className="text-sm font-semibold mb-4">Daily Activity (14 days)</h3>
          {dailyData.length > 0 ? (
            <ResponsiveContainer width="100%" height={250}>
              <BarChart data={dailyData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="leads" fill="#3b82f6" name="Leads" radius={[2,2,0,0]} />
                <Bar dataKey="sent" fill="#8b5cf6" name="Sent" radius={[2,2,0,0]} />
                <Bar dataKey="replies" fill="#10b981" name="Replies" radius={[2,2,0,0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-[250px] flex items-center justify-center text-gray-400 text-sm">No data yet</div>
          )}
        </div>

        {/* Pipeline Funnel */}
        <div className="card p-6">
          <h3 className="text-sm font-semibold mb-4">Lead Pipeline</h3>
          {pipelineData.length > 0 ? (
            <ResponsiveContainer width="100%" height={250}>
              <PieChart>
                <Pie data={pipelineData} cx="50%" cy="50%" innerRadius={50} outerRadius={100}
                     dataKey="value" label={({ name, value }) => `${name}: ${value}`}>
                  {pipelineData.map((_, index) => (
                    <Cell key={index} fill={COLORS[index % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-[250px] flex items-center justify-center text-gray-400 text-sm">No leads yet</div>
          )}
        </div>
      </div>

      {/* Recent Activity */}
      <div className="card p-6">
        <h3 className="text-sm font-semibold mb-4">Recent Activity</h3>
        <div className="space-y-3 max-h-80 overflow-y-auto">
          {(activity?.activities || []).slice(0, 15).map(a => (
            <div key={a.id} className="flex items-center justify-between py-2 border-b border-gray-100 dark:border-gray-700 last:border-0">
              <div>
                <p className="text-sm font-medium">{a.action.replace(/_/g, ' ')}</p>
                <p className="text-xs text-gray-500">{a.entity_type} {a.user_name ? `by ${a.user_name}` : ''}</p>
              </div>
              <span className="text-xs text-gray-400">
                {new Date(a.created_at).toLocaleString()}
              </span>
            </div>
          ))}
          {(!activity?.activities || activity.activities.length === 0) && (
            <p className="text-sm text-gray-400 text-center py-4">No activity yet</p>
          )}
        </div>
      </div>
    </div>
  );
}
