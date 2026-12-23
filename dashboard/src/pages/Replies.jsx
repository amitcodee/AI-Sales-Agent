import { useState } from 'react';
import { useApi, useAction } from '../hooks/useApi';
import api from '../utils/api';
import ErrorBanner from '../components/ErrorBanner';
import { label } from '../utils/format';
import { Inbox, ThumbsUp, ThumbsDown, MessageCircle, Calendar } from 'lucide-react';

const classificationIcons = {
  positive: { icon: ThumbsUp, color: 'text-green-500' },
  interested: { icon: ThumbsUp, color: 'text-blue-500' },
  meeting_request: { icon: Calendar, color: 'text-purple-500' },
  pricing_request: { icon: MessageCircle, color: 'text-blue-500' },
  more_info: { icon: MessageCircle, color: 'text-blue-500' },
  negative: { icon: ThumbsDown, color: 'text-red-500' },
  not_interested: { icon: ThumbsDown, color: 'text-orange-500' },
};

const sentimentBadge = { positive: 'badge-green', neutral: 'badge-gray', negative: 'badge-red' };

export default function Replies() {
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState(null);

  const params = new URLSearchParams({ limit: 50 });
  if (filter) params.set('classification', filter);

  const { busy, run } = useAction();
  const { data, loading, error, refetch } = useApi(`/replies?${params}`);
  const replies = data?.replies || [];

  const { data: detail, refetch: refetchDetail } = useApi(selected ? `/replies/${selected}` : null);

  const act = async (key, request, success) => {
    await run(key, request, success);
    refetch();
    refetchDetail();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold">Reply Inbox</h2>
          <p className="text-sm text-gray-500">{data?.pagination?.total || 0} replies</p>
        </div>
        <button className="btn-secondary" disabled={busy !== null} onClick={() => act('inbox', () => api.post('/pipeline/jobs/inbox'), r => r.skipped || `${r.processed} new replies`)}>
          {busy === 'inbox' ? 'Checking...' : 'Check inbox now'}
        </button>
      </div>
      <ErrorBanner error={error} onRetry={refetch} />

      <div className="flex gap-2 flex-wrap">
        {['', 'positive', 'interested', 'meeting_request', 'pricing_request', 'more_info', 'not_interested', 'negative', 'out_of_office', 'unsubscribe', 'bounce'].map(f => (
          <button key={f} onClick={() => setFilter(f)}
            className={`text-xs px-3 py-1.5 rounded-full ${filter === f ? 'bg-primary-600 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'}`}>
            {label(f) || 'All'}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="text-center py-8 text-gray-400">Loading...</div>
      ) : replies.length === 0 ? (
        <div className="card p-12 text-center">
          <Inbox size={48} className="mx-auto text-gray-300 mb-4" />
          <p className="text-gray-500">No replies yet</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-1 space-y-2 max-h-[600px] overflow-y-auto">
            {replies.map(r => {
              const cls = classificationIcons[r.classification];
              const Icon = cls?.icon || MessageCircle;

              return (
                <div key={r.id} onClick={() => setSelected(r.id)}
                  className={`card p-3 cursor-pointer hover:border-primary-300 ${selected === r.id ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/20' : ''}`}>
                  <div className="flex items-start gap-3">
                    <Icon size={18} className={cls?.color || 'text-gray-400'} />
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-sm truncate">{r.from_name || r.from_email}</p>
                      <p className="text-xs text-gray-500 truncate">{r.subject || 'No subject'}</p>
                      <div className="flex items-center gap-2 mt-1">
                        {r.classification && <span className={`badge text-xs ${sentimentBadge[r.sentiment] || 'badge-gray'}`}>{label(r.classification)}</span>}
                        <span className="text-xs text-gray-400">{new Date(r.received_at).toLocaleString()}</span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="lg:col-span-2 card p-6">
            {detail?.reply ? (
              <div>
                <div className="flex items-start justify-between mb-4">
                  <div>
                    <h3 className="font-semibold">{detail.reply.from_name || detail.reply.from_email}</h3>
                    <p className="text-sm text-gray-500">{detail.reply.contact_email} - {detail.reply.company_name || ''}</p>
                    <p className="text-sm font-medium mt-2">{detail.reply.subject}</p>
                  </div>
                  <div className="flex gap-2">
                    {detail.reply.classification && <span className={`badge ${sentimentBadge[detail.reply.sentiment] || 'badge-gray'}`}>{label(detail.reply.classification)}</span>}
                    {detail.reply.has_meeting_intent && <span className="badge badge-purple">Meeting Intent</span>}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 mb-4">
                  <select className="input-field w-auto" aria-label="Classification" disabled={busy !== null} value={detail.reply.classification || ''}
                    onChange={e => act('set', () => api.put(`/replies/${selected}/classify`, { classification: e.target.value, sentiment: detail.reply.sentiment || 'neutral', has_meeting_intent: detail.reply.has_meeting_intent }), 'Classification saved')}>
                    <option value="" disabled>Not classified</option>
                    {['positive', 'interested', 'meeting_request', 'pricing_request', 'more_info', 'not_interested', 'negative', 'out_of_office', 'unsubscribe', 'bounce', 'spam', 'unknown'].map(c => <option key={c} value={c}>{label(c)}</option>)}
                  </select>
                  <button className="btn-secondary" disabled={busy !== null} onClick={() => act('ai', () => api.post(`/pipeline/replies/${selected}/classify`), 'Classified')}>{busy === 'ai' ? 'Reading...' : 'Classify with AI'}</button>
                </div>
                {detail.reply.ai_summary && (
                  <div className="p-3 bg-blue-50 dark:bg-blue-900/20 rounded-lg mb-4">
                    <p className="text-xs font-medium text-blue-700 dark:text-blue-300 mb-1">AI Summary</p>
                    <p className="text-sm">{detail.reply.ai_summary}</p>
                  </div>
                )}
                <div className="text-sm whitespace-pre-wrap text-gray-700 dark:text-gray-300 max-h-96 overflow-y-auto">
                  {detail.reply.body_text || 'No body content'}
                </div>
              </div>
            ) : (
              <div className="text-center py-12">
                <Inbox size={32} className="mx-auto text-gray-300 mb-2" />
                <p className="text-sm text-gray-400">Select a reply to view details</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
