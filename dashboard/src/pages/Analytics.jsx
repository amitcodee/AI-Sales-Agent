import { useApi } from '../hooks/useApi';
import ErrorBanner from '../components/ErrorBanner';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LineChart, Line, Legend } from 'recharts';

export default function Analytics() {
  const { data: overview, error, refetch } = useApi('/analytics/overview');
  const { data: daily } = useApi('/analytics/daily?days=30');
  const { data: replyRates } = useApi('/analytics/reply-rates');

  const stats = overview?.stats || {};

  const dailyData = (daily?.daily || []).map(d => ({
    date: new Date(d.date).toLocaleDateString('en', { month: 'short', day: 'numeric' }),
    leads: parseInt(d.new_leads),
    sent: parseInt(d.emails_sent),
    replies: parseInt(d.replies_received),
    meetings: parseInt(d.meetings_detected),
  }));

  // Counts arrive as strings
  const rates = (replyRates?.replyRates || []).map(r => ({ email_type: r.email_type, sent: Number(r.sent), replied: Number(r.replied) }));

  const totalSent = parseInt(stats.emails_sent || 0);
  const totalReplies = parseInt(stats.total_replies || 0);
  const replyRate = totalSent > 0 ? ((totalReplies / totalSent) * 100).toFixed(1) : 0;
  const positiveRate = totalReplies > 0 ? ((parseInt(stats.positive_replies || 0) / totalReplies) * 100).toFixed(1) : 0;
  const meetingRate = totalReplies > 0 ? ((parseInt(stats.confirmed_meetings || 0) / totalReplies) * 100).toFixed(1) : 0;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold">Analytics</h2>
        <p className="text-sm text-gray-500">Performance metrics and trends</p>
      </div>

      <ErrorBanner error={error} onRetry={refetch} />

      {/* Key Metrics */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {[
          { label: 'Overall Reply Rate', value: `${replyRate}%`, sub: `${totalReplies} of ${totalSent} emails` },
          { label: 'Positive Reply Rate', value: `${positiveRate}%`, sub: `${stats.positive_replies || 0} positive` },
          { label: 'Meeting Conversion', value: `${meetingRate}%`, sub: `${stats.confirmed_meetings || 0} meetings` },
          { label: 'Bounce Rate', value: totalSent > 0 ? `${((parseInt(stats.emails_bounced || 0) / totalSent) * 100).toFixed(1)}%` : '0%', sub: `${stats.emails_bounced || 0} bounced` },
        ].map((m, i) => (
          <div key={i} className="card p-4">
            <p className="text-xs text-gray-500 uppercase tracking-wider">{m.label}</p>
            <p className="text-3xl font-bold mt-1">{m.value}</p>
            <p className="text-xs text-gray-400 mt-1">{m.sub}</p>
          </div>
        ))}
      </div>

      {/* Activity Over Time */}
      <div className="card p-6">
        <h3 className="text-sm font-semibold mb-4">Activity Over Time (30 days)</h3>
        {dailyData.length > 0 ? (
          <ResponsiveContainer width="100%" height={300}>
            <LineChart data={dailyData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
              <XAxis dataKey="date" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <Tooltip />
              <Legend />
              <Line type="monotone" dataKey="leads" stroke="#3b82f6" name="New Leads" strokeWidth={2} />
              <Line type="monotone" dataKey="sent" stroke="#8b5cf6" name="Emails Sent" strokeWidth={2} />
              <Line type="monotone" dataKey="replies" stroke="#10b981" name="Replies" strokeWidth={2} />
              <Line type="monotone" dataKey="meetings" stroke="#f59e0b" name="Meetings" strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="h-[300px] flex items-center justify-center text-gray-400">No data available</div>
        )}
      </div>

      {/* Reply Rates by Email Type */}
      <div className="card p-6">
        <h3 className="text-sm font-semibold mb-4">Reply Rate by Email Type</h3>
        {rates.length > 0 ? (
          <ResponsiveContainer width="100%" height={250}>
            <BarChart data={rates}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
              <XAxis dataKey="email_type" tick={{ fontSize: 12 }} />
              <YAxis tick={{ fontSize: 12 }} />
              <Tooltip />
              <Bar dataKey="sent" fill="#93c5fd" name="Sent" radius={[2,2,0,0]} />
              <Bar dataKey="replied" fill="#10b981" name="Replied" radius={[2,2,0,0]} />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <div className="h-[250px] flex items-center justify-center text-gray-400">No email data yet</div>
        )}
      </div>
    </div>
  );
}
