import { useApi } from '../hooks/useApi';
import ErrorBanner from '../components/ErrorBanner';
import { FileSearch, Globe, AlertTriangle, Lightbulb } from 'lucide-react';

export default function Research() {
  const { data, loading, error, refetch } = useApi('/research?limit=50');
  const research = data?.research || [];

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl font-bold">Business Research</h2>
        <p className="text-sm text-gray-500">{research.length} research reports</p>
      </div>

      <ErrorBanner error={error} onRetry={refetch} />
      {loading ? (
        <div className="text-center py-8 text-gray-400">Loading...</div>
      ) : research.length === 0 ? (
        <div className="card p-12 text-center">
          <FileSearch size={48} className="mx-auto text-gray-300 mb-4" />
          <p className="text-gray-500">No research reports yet</p>
          <p className="text-sm text-gray-400 mt-1">Research is generated when leads are processed through the pipeline</p>
        </div>
      ) : (
        <div className="grid gap-4">
          {research.map(r => (
            <div key={r.id} className="card p-6">
              <div className="flex items-start justify-between mb-3">
                <div>
                  <h3 className="font-semibold text-lg">{r.company_name || 'Unknown Company'}</h3>
                  {r.website && (
                    <a href={r.website} target="_blank" rel="noopener noreferrer" className="text-sm text-primary-600 flex items-center gap-1">
                      <Globe size={12} /> {r.website}
                    </a>
                  )}
                </div>
                <span className={`badge ${r.research_status === 'completed' ? 'badge-green' : 'badge-yellow'}`}>
                  {r.research_status}
                </span>
              </div>

              {r.summary && <p className="text-sm text-gray-600 dark:text-gray-300 mb-4">{r.summary}</p>}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                {r.pain_points?.length > 0 && (
                  <div>
                    <h4 className="font-medium flex items-center gap-1 mb-2"><AlertTriangle size={14} className="text-yellow-500" /> Pain Points</h4>
                    <ul className="space-y-1">{r.pain_points.map((p, i) => <li key={i} className="text-gray-600 dark:text-gray-300">- {p}</li>)}</ul>
                  </div>
                )}
                {r.opportunities?.length > 0 && (
                  <div>
                    <h4 className="font-medium flex items-center gap-1 mb-2"><Lightbulb size={14} className="text-green-500" /> Opportunities</h4>
                    <ul className="space-y-1">{r.opportunities.map((o, i) => <li key={i} className="text-gray-600 dark:text-gray-300">- {o}</li>)}</ul>
                  </div>
                )}
                {r.tech_stack?.length > 0 && (
                  <div>
                    <h4 className="font-medium mb-2">Tech Stack</h4>
                    <div className="flex flex-wrap gap-1">{r.tech_stack.map((t, i) => <span key={i} className="badge badge-blue">{t}</span>)}</div>
                  </div>
                )}
                {r.website_issues?.length > 0 && (
                  <div>
                    <h4 className="font-medium mb-2">Website Issues</h4>
                    <ul className="space-y-1">{r.website_issues.map((w, i) => <li key={i} className="text-red-600 dark:text-red-400 text-xs">- {w}</li>)}</ul>
                  </div>
                )}
              </div>

              <p className="text-xs text-gray-400 mt-4">
                Researched: {r.researched_at ? new Date(r.researched_at).toLocaleString() : 'Pending'}
                {r.ai_model_used && ` | Model: ${r.ai_model_used}`}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
