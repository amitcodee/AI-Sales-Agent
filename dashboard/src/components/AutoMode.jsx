import { Zap } from 'lucide-react';
import { useApi, useAction } from '../hooks/useApi';
import api from '../utils/api';

// One switch for the whole pipeline: find, write, approve, send and follow up without asking.
export default function AutoMode({ onChange }) {
  const { data, refetch } = useApi('/pipeline/automatic');
  const { busy, run } = useAction();
  if (!data) return null;

  const toggle = async () => {
    const message = (r) => (r.enabled
      ? `Fully automatic is on.${r.approved ? ` ${r.approved} waiting emails approved.` : ''}`
      : 'Fully automatic is off. New emails wait for your approval.');
    await run('auto', () => api.put('/pipeline/automatic', { enabled: !data.enabled }), message);
    refetch();
    onChange?.();
  };

  return (
    <section aria-label="Fully automatic mode" className={`card p-4 flex flex-wrap items-center justify-between gap-4 ${data.enabled ? 'border-green-500 dark:border-green-600' : ''}`}>
      <div className="flex items-start gap-3 min-w-0 flex-1 basis-72">
        <Zap size={22} className={`mt-0.5 shrink-0 ${data.enabled ? 'text-green-600' : 'text-gray-400'}`} />
        <div className="space-y-1">
          <p className="font-semibold">Fully automatic: {data.enabled ? 'on' : 'off'}</p>
          <p className="text-sm text-gray-500">
            {data.enabled
              ? `Finds leads, writes, approves, sends and follows up by itself. At most ${data.daily_limit} emails a day.`
              : 'Turn this on and the system finds leads, writes, approves, sends and follows up without asking you.'}
          </p>
          {data.missing.length > 0 && <p className="text-sm text-yellow-700 dark:text-yellow-400">Still needed: {data.missing.join(', ')}</p>}
        </div>
      </div>
      <button type="button" onClick={toggle} disabled={busy !== null} className={data.enabled ? 'btn-secondary' : 'btn-primary'}>
        {busy ? 'Saving...' : data.enabled ? 'Turn off' : 'Turn on fully automatic'}
      </button>
    </section>
  );
}
