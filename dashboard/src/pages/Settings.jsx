import { useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { useApi, useAction } from '../hooks/useApi';
import api from '../utils/api';
import ErrorBanner from '../components/ErrorBanner';
import { fromLines, label, toLines } from '../utils/format';

const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const NOTIFICATIONS = ['new_lead', 'qualified_lead', 'positive_reply', 'meeting_request', 'meeting_confirmed', 'meeting_cancelled', 'email_bounced', 'smtp_error', 'workflow_failure', 'daily_report'];

const Field = ({ title, hint, children }) => (
  <label className="block">
    <span className="block text-sm font-medium mb-1">{title}</span>
    {children}
    {hint && <span className="block text-xs text-gray-500 mt-1">{hint}</span>}
  </label>
);

// One tab: local copy of its values, saved together.
function Section({ initial, onSave, busy, children }) {
  const [form, setForm] = useState(initial);
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  return (
    <form className="space-y-4" onSubmit={e => { e.preventDefault(); onSave(form); }}>
      {children(form, set, setForm)}
      <button className="btn-primary" disabled={busy !== null}>{busy === 'save' ? 'Saving...' : 'Save'}</button>
    </form>
  );
}

function Password() {
  const { busy, run } = useAction();
  const empty = { currentPassword: '', newPassword: '', repeat: '' };
  const [form, setForm] = useState(empty);
  const mismatch = form.repeat !== '' && form.repeat !== form.newPassword;
  const input = (key, title, autoComplete) => (
    <Field title={title}>
      <input className="input-field" type="password" required minLength={key === 'currentPassword' ? undefined : 8} autoComplete={autoComplete}
        value={form[key]} onChange={e => setForm({ ...form, [key]: e.target.value })} />
    </Field>
  );
  return (
    <form className="space-y-4 max-w-md" onSubmit={async e => {
      e.preventDefault();
      if (await run('pw', () => api.post('/auth/change-password', form), 'Password changed')) setForm(empty);
    }}>
      {input('currentPassword', 'Current password', 'current-password')}
      {input('newPassword', 'New password (8 characters or more)', 'new-password')}
      {input('repeat', 'Repeat new password', 'new-password')}
      {mismatch && <p className="text-sm text-red-600">Passwords do not match</p>}
      <button className="btn-primary" disabled={busy !== null || mismatch}>Change password</button>
    </form>
  );
}

function Connections() {
  const [results, setResults] = useState({});
  const [testing, setTesting] = useState(null);
  const test = async (type) => {
    setTesting(type);
    let result;
    try { result = await api.post(`/integrations/test/${type}`); } catch (err) { result = { success: false, error: err.message }; }
    setResults(r => ({ ...r, [type]: result }));
    setTesting(null);
  };
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-500">Servers and passwords are set as environment variables on the backend, not here.</p>
      {[['smtp', 'Outgoing mail (SMTP)'], ['imap', 'Incoming mail (IMAP)'], ['ollama', 'AI model (Ollama)']].map(([type, title]) => (
        <div key={type} className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium w-48">{title}</span>
          <button className="btn-secondary" disabled={testing !== null} onClick={() => test(type)}>{testing === type ? 'Testing...' : 'Test connection'}</button>
          {results[type] && testing !== type && (
            <span className={`inline-flex items-center gap-1 text-sm ${results[type].success ? 'text-green-600' : 'text-red-600'}`}>
              {results[type].success ? <><CheckCircle2 size={16} /> Connected {results[type].model}</> : <><XCircle size={16} /> {results[type].error}</>}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

const tabs = ['connections', 'company', 'sending', 'leads', 'notifications', 'password'];

export default function Settings() {
  const [tab, setTab] = useState('connections');
  const { data, error, refetch } = useApi('/settings');
  const { busy, run } = useAction();
  const s = data?.settings;

  const save = async (settings) => {
    if (await run('save', () => api.put('/settings', { settings }), 'Settings saved')) refetch();
  };

  return (
    <div className="space-y-4">
      <h2 className="text-2xl font-bold">Settings</h2>
      <div className="flex gap-2 border-b border-gray-200 dark:border-gray-700 overflow-x-auto">
        {tabs.map(t => (
          <button key={t} onClick={() => setTab(t)} className={`px-4 py-2 text-sm font-medium border-b-2 ${tab === t ? 'border-primary-600 text-primary-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
            {label(t)}
          </button>
        ))}
      </div>
      <ErrorBanner error={error} onRetry={refetch} />

      <div className="card p-6">
        {tab === 'connections' && <Connections />}
        {tab === 'password' && <Password />}

        {s && tab === 'company' && (
          <Section busy={busy}
            initial={{ name: s.company_info?.name || '', website: s.company_info?.website || '', services: toLines(s.company_info?.services), signature: s.email_signature || '' }}
            onSave={f => save({ company_info: { name: f.name, website: f.website, services: fromLines(f.services) }, email_signature: f.signature })}>
            {(f, set) => <>
              <Field title="Company name"><input className="input-field" value={f.name} onChange={set('name')} /></Field>
              <Field title="Website"><input className="input-field" value={f.website} onChange={set('website')} /></Field>
              <Field title="Services you offer" hint="One per line. The AI uses these when writing emails."><textarea className="input-field" rows={4} value={f.services} onChange={set('services')} /></Field>
              <Field title="Email signature" hint="Added to every email, followed by a line on how to opt out."><textarea className="input-field" rows={4} value={f.signature} onChange={set('signature')} /></Field>
            </>}
          </Section>
        )}

        {s && tab === 'sending' && (
          <Section busy={busy}
            initial={{
              daily: s.daily_email_limit ?? 50, domain: s.per_domain_hourly_limit ?? 5, auto: s.auto_send_enabled === true || s.auto_send_enabled === 'true',
              start: s.working_hours?.start || '09:00', end: s.working_hours?.end || '18:00', timezone: s.working_hours?.timezone || 'UTC', days: s.working_hours?.days || [1, 2, 3, 4, 5],
              f1: s.follow_up_intervals?.follow_up_1 ?? 3, f2: s.follow_up_intervals?.follow_up_2 ?? 7, f3: s.follow_up_intervals?.follow_up_3 ?? 14,
            }}
            onSave={f => save({
              daily_email_limit: Number(f.daily), per_domain_hourly_limit: Number(f.domain), auto_send_enabled: f.auto,
              working_hours: { start: f.start, end: f.end, timezone: f.timezone, days: f.days },
              follow_up_intervals: { follow_up_1: Number(f.f1), follow_up_2: Number(f.f2), follow_up_3: Number(f.f3) },
            })}>
            {(f, set, setForm) => <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field title="Emails per day"><input className="input-field" type="number" min="0" required value={f.daily} onChange={set('daily')} /></Field>
                <Field title="Emails per domain per hour"><input className="input-field" type="number" min="0" required value={f.domain} onChange={set('domain')} /></Field>
                <Field title="Send from"><input className="input-field" type="time" required value={f.start} onChange={set('start')} /></Field>
                <Field title="Send until"><input className="input-field" type="time" required value={f.end} onChange={set('end')} /></Field>
              </div>
              <Field title="Time zone">
                <select className="input-field" value={f.timezone} onChange={set('timezone')}>
                  {[...new Set([f.timezone, 'UTC', ...Intl.supportedValuesOf('timeZone')])].map(z => <option key={z}>{z}</option>)}
                </select>
              </Field>
              <fieldset className="flex flex-wrap gap-4">
                <legend className="text-sm font-medium mb-1">Sending days</legend>
                {DAYS.map(([day, name]) => (
                  <label key={day} className="flex items-center gap-1 text-sm">
                    <input type="checkbox" checked={f.days.includes(day)} onChange={e => setForm({ ...f, days: e.target.checked ? [...f.days, day] : f.days.filter(d => d !== day) })} /> {name}
                  </label>
                ))}
              </fieldset>
              <fieldset>
                <legend className="text-sm font-medium mb-1">Follow-ups, in days after the first email (0 turns one off)</legend>
                <div className="flex gap-3">
                  {['f1', 'f2', 'f3'].map((k, i) => <input key={k} aria-label={`Follow-up ${i + 1}`} className="input-field w-24" type="number" min="0" required value={f[k]} onChange={set(k)} />)}
                </div>
              </fieldset>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={f.auto} onChange={set('auto')} />
                <span>Send without approval<span className="block text-xs text-red-600">AI-written emails go straight to real people. Leave off until you trust the drafts.</span></span>
              </label>
            </>}
          </Section>
        )}

        {s && tab === 'leads' && (
          <Section busy={busy}
            initial={{
              industries: toLines(s.target_industries), locations: toLines(s.target_locations), enabled: s.lead_discovery_config?.enabled === true,
              areas: toLines(s.lead_discovery_config?.areas), categories: toLines(s.lead_discovery_config?.categories), limit: s.lead_discovery_config?.limit ?? 25,
            }}
            onSave={f => save({
              target_industries: fromLines(f.industries), target_locations: fromLines(f.locations),
              lead_discovery_config: { enabled: f.enabled, areas: fromLines(f.areas), categories: fromLines(f.categories), limit: Number(f.limit) },
            })}>
            {(f, set) => <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field title="Target industries" hint="One per line. Matching leads score higher."><textarea className="input-field" rows={4} value={f.industries} onChange={set('industries')} /></Field>
                <Field title="Target cities or countries" hint="One per line."><textarea className="input-field" rows={4} value={f.locations} onChange={set('locations')} /></Field>
              </div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.enabled} onChange={set('enabled')} /> Find new leads automatically in OpenStreetMap</label>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field title="Areas" hint="City or region names as written locally, one per line, e.g. München."><textarea className="input-field" rows={4} value={f.areas} onChange={set('areas')} /></Field>
                <Field title="Categories" hint="OpenStreetMap tags, one per line, e.g. shop=furniture or craft=carpenter."><textarea className="input-field" rows={4} value={f.categories} onChange={set('categories')} /></Field>
              </div>
              <Field title="Leads per area and run"><input className="input-field w-24" type="number" min="1" max="200" required value={f.limit} onChange={set('limit')} /></Field>
            </>}
          </Section>
        )}

        {s && tab === 'notifications' && (
          <Section busy={busy} initial={Object.fromEntries(NOTIFICATIONS.map(n => [n, s.notification_preferences?.[n] !== false]))}
            onSave={f => save({ notification_preferences: f })}>
            {(f, set) => <>
              <p className="text-sm text-gray-500">Emailed to NOTIFY_EMAIL_1 and NOTIFY_EMAIL_2, set on the backend.</p>
              {NOTIFICATIONS.map(n => <label key={n} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f[n]} onChange={set(n)} /> {label(n)}</label>)}
            </>}
          </Section>
        )}
      </div>
    </div>
  );
}
