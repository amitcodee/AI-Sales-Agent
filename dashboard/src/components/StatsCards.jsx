import { Building2, Users, Mail, MessageSquare, CalendarDays, TrendingUp, AlertCircle, CheckCircle2 } from 'lucide-react';

const statConfig = [
  { key: 'total_leads', label: 'Total Leads', icon: Building2, color: 'blue' },
  { key: 'verified_contacts', label: 'Verified Contacts', icon: Users, color: 'green' },
  { key: 'emails_sent', label: 'Emails Sent', icon: Mail, color: 'purple' },
  { key: 'total_replies', label: 'Replies', icon: MessageSquare, color: 'yellow' },
  { key: 'positive_replies', label: 'Positive Replies', icon: TrendingUp, color: 'emerald' },
  { key: 'confirmed_meetings', label: 'Meetings Confirmed', icon: CalendarDays, color: 'indigo' },
  { key: 'emails_bounced', label: 'Bounced', icon: AlertCircle, color: 'red' },
  { key: 'converted_leads', label: 'Converted', icon: CheckCircle2, color: 'teal' },
];

const colorMap = {
  blue: 'bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400',
  green: 'bg-green-50 text-green-600 dark:bg-green-900/30 dark:text-green-400',
  purple: 'bg-purple-50 text-purple-600 dark:bg-purple-900/30 dark:text-purple-400',
  yellow: 'bg-yellow-50 text-yellow-600 dark:bg-yellow-900/30 dark:text-yellow-400',
  emerald: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400',
  indigo: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-400',
  red: 'bg-red-50 text-red-600 dark:bg-red-900/30 dark:text-red-400',
  teal: 'bg-teal-50 text-teal-600 dark:bg-teal-900/30 dark:text-teal-400',
};

export default function StatsCards({ stats }) {
  if (!stats) return null;

  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
      {statConfig.map(({ key, label, icon: Icon, color }) => (
        <div key={key} className="card p-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wider">{label}</p>
              <p className="text-2xl font-bold mt-1">{parseInt(stats[key] || 0).toLocaleString()}</p>
            </div>
            <div className={`p-2.5 rounded-lg ${colorMap[color]}`}>
              <Icon size={20} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
