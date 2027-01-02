import { ExternalLink, Play } from 'lucide-react';
import { useApi, useAction } from '../hooks/useApi';
import api from '../utils/api';
import ErrorBanner from '../components/ErrorBanner';
import { dateTime, safeUrl } from '../utils/format';

// job: name in the API. record: name the backend logs runs under.
const jobs = [
  { file: '01', job: 'discovery', record: 'lead_discovery', name: 'Lead discovery', every: '6 AM', desc: 'Finds businesses by AI web search or OpenStreetMap, using the locations in Settings > Leads' },
  { file: '15', job: 'leads', record: 'lead_pipeline', name: 'Lead pipeline', every: '15 min', desc: 'Scores and researches new leads, finds contacts and drafts the first email' },
  { file: '08', job: 'send-queue', record: 'send_queue', name: 'Send queue', every: '10 min', desc: 'Sends approved emails during working hours' },
  { job: 'whatsapp', record: 'whatsapp', name: 'WhatsApp to leads', every: '10 min', desc: 'Sends one WhatsApp message through OpenWA to a business that got the first email, if that is turned on in Settings > Connections' },
  { file: '09', job: 'followups', record: 'follow_ups', name: 'Follow-ups', every: 'Hourly', desc: 'Drafts follow-ups that are due' },
  { file: '10', job: 'inbox', record: 'inbox', name: 'Reply inbox', every: '5 min', desc: 'Fetches and classifies replies, and detects meetings' },
  { file: '17', job: 'report', record: 'daily_report', name: 'Daily report', every: '9 AM', desc: 'Emails a summary to the admins' },
];

const outcome = (run) => {
  if (!run) return 'Never run';
  if (run.status === 'failed') return run.error_message;
  if (run.output_data?.skipped) return `Skipped: ${run.output_data.skipped}`;
  const errors = run.output_data?.errors?.length || 0;
  return `${run.items_processed} processed${errors ? `, ${errors} with errors` : ''}`;
};

export default function Workflows() {
  const { data, error, refetch } = useApi('/pipeline/status');
  const { busy, run } = useAction();
  const latest = Object.fromEntries((data?.latest || []).map(r => [r.workflow_name, r]));
  const n8n = safeUrl(data?.n8nUrl);

  const start = async (job) => {
    await run(job.job, () => api.post(`/pipeline/jobs/${job.job}`), r => `${job.name}: ${r.skipped || `${r.processed} processed`}`);
    refetch();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold">Workflows</h2>
          <p className="text-sm text-gray-500">{data?.scheduler === false ? 'n8n runs these on a schedule.' : 'These run on their own, on the schedule shown.'} You can also start them here.</p>
        </div>
        {n8n && <a href={n8n.href} target="_blank" rel="noopener noreferrer" className="btn-secondary inline-flex items-center gap-2">Open n8n <ExternalLink size={14} /></a>}
      </div>
      <ErrorBanner error={error} onRetry={refetch} />

      {jobs.map(job => {
        const last = latest[job.record];
        return (
          <div key={job.job} className="card p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex-1 min-w-[220px]">
              <p className="font-medium text-sm">{job.name} <span className="badge badge-blue ml-1">{job.every}</span></p>
              <p className="text-xs text-gray-500">{job.desc}{job.file && ` (workflow ${job.file})`}</p>
              <p className={`text-xs mt-1 ${last?.status === 'failed' ? 'text-red-600' : 'text-gray-400'}`}>
                {outcome(last)}{last && `, ${dateTime(last.started_at)}`}
              </p>
            </div>
            <button className="btn-secondary inline-flex items-center gap-2" disabled={busy !== null} onClick={() => start(job)}>
              <Play size={14} /> {busy === job.job ? 'Running...' : 'Run now'}
            </button>
          </div>
        );
      })}

      {data?.failures.length > 0 && (
        <div className="card p-4">
          <h3 className="text-sm font-semibold mb-2">Recent failures</h3>
          {data.failures.map(f => (
            <p key={f.id} className="text-xs py-1 text-gray-600 dark:text-gray-300">{dateTime(f.started_at)}, {f.workflow_name}: {f.error_message}</p>
          ))}
        </div>
      )}
    </div>
  );
}
