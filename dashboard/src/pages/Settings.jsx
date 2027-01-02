import { useEffect, useState } from 'react';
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

// Port and encryption go together, so they are one choice. Other ports can still be typed.
const SMTP_PORTS = { true: 465, false: 587 };
const IMAP_PORTS = { true: 993, false: 143 };

function TestResult({ result }) {
  if (!result) return null;
  return (
    <p role="status" className={`flex items-center gap-1 text-sm ${result.success ? 'text-green-600' : 'text-red-600'}`}>
      {result.success ? <><CheckCircle2 size={16} className="shrink-0" /> {result.message || 'Connected'}</> : <><XCircle size={16} className="shrink-0" /> {result.error}</>}
    </p>
  );
}

function MailServer({ type, saved, onSaved }) {
  const isSmtp = type === 'smtp';
  const ports = isSmtp ? SMTP_PORTS : IMAP_PORTS;
  const { busy, run } = useAction();
  const [form, setForm] = useState({ ...saved, password: '' });
  const [result, setResult] = useState(null);
  const [testTo, setTestTo] = useState('');
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  const check = async (path, body) => {
    try { return await api.post(`/integrations/test/${path}`, body); } catch (err) { return { success: false, error: err.message }; }
  };
  const saveAndTest = async (e) => {
    e.preventDefault();
    setResult(null);
    const data = await run('save', async () => {
      const updated = await api.put(`/settings/connections/${type}`, { ...form, port: Number(form.port) });
      setResult(updated[type].host ? await check(type) : null);
      return updated;
    }, 'Settings saved');
    if (!data) return;
    setForm({ ...data[type], password: '' });
    onSaved(data);
  };

  return (
    <form className="space-y-4" onSubmit={saveAndTest}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Field title="Server" hint={saved.source === 'dashboard' ? 'Clear this to go back to the values set on the server.' : undefined}>
          <input className="input-field" placeholder={isSmtp ? 'smtp.example.com' : 'imap.example.com'} value={form.host} onChange={set('host')} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field title="Encryption">
            <select className="input-field" value={String(form.secure)} onChange={e => {
              const secure = e.target.value === 'true';
              setForm({ ...form, secure, port: ports[secure] });
            }}>
              <option value="true">SSL/TLS</option>
              <option value="false">STARTTLS</option>
            </select>
          </Field>
          <Field title="Port"><input className="input-field" type="number" min="1" max="65535" required value={form.port} onChange={set('port')} /></Field>
        </div>
        <Field title="User name" hint="Usually the full email address."><input className="input-field" autoComplete="off" value={form.user} onChange={set('user')} /></Field>
        <Field title="Password" hint={saved.has_password ? 'Leave empty to keep the saved password.' : 'Gmail and Microsoft accounts may need an app password.'}>
          <input className="input-field" type="password" autoComplete="new-password" placeholder={saved.has_password ? '••••••••' : ''} value={form.password} onChange={set('password')} />
        </Field>
        {isSmtp ? <>
          <Field title="Sender name"><input className="input-field" value={form.fromName} onChange={set('fromName')} /></Field>
          <Field title="Sender email" hint="Empty: the user name is used."><input className="input-field" type="email" value={form.fromEmail} onChange={set('fromEmail')} /></Field>
        </> : <Field title="Folder"><input className="input-field" value={form.mailbox} onChange={set('mailbox')} /></Field>}
      </div>
      <button className="btn-primary" disabled={busy !== null}>{busy === 'save' ? 'Saving and testing...' : 'Save and test'}</button>
      {isSmtp && saved.host && (
        <div className="flex flex-wrap items-center gap-2">
          <input className="input-field max-w-xs" type="email" aria-label="Send a test email to" placeholder="you@example.com" value={testTo} onChange={e => setTestTo(e.target.value)} />
          <button type="button" className="btn-secondary" disabled={busy !== null || !testTo} onClick={() => run('send', async () => {
            const sent = await check('smtp/send', { to_email: testTo });
            setResult(sent.success ? { ...sent, message: `Test email sent to ${testTo}` } : sent);
          })}>{busy === 'send' ? 'Sending...' : 'Send test email'}</button>
        </div>
      )}
      <TestResult result={result} />
    </form>
  );
}

function OllamaModel({ saved, onSaved }) {
  const { busy, run } = useAction();
  const [model, setModel] = useState(saved.model);
  const [result, setResult] = useState(null);
  return (
    <form className="space-y-4" onSubmit={async e => {
      e.preventDefault();
      setResult(null);
      const data = await run('save', async () => {
        const updated = await api.put('/settings/connections/ollama', { model });
        try {
          const test = await api.post('/integrations/test/ollama');
          setResult({ ...test, message: `Connected to ${test.model}` });
        } catch (err) { setResult({ success: false, error: err.message }); }
        return updated;
      }, 'Settings saved');
      if (data) { setModel(data.ollama.model); onSaved(data); }
    }}>
      <Field title="Model" hint="Must already be installed in Ollama. Empty: the model set on the server.">
        <input className="input-field max-w-md" value={model} onChange={e => setModel(e.target.value)} />
      </Field>
      <button className="btn-primary" disabled={busy !== null}>{busy ? 'Saving and testing...' : 'Save and test'}</button>
      <TestResult result={result} />
    </form>
  );
}

function AiPlatform({ saved, onSaved }) {
  const { busy, run } = useAction();
  const [form, setForm] = useState({ provider: saved.provider, model: saved.model, writing: saved.writing, key: '' });
  const [models, setModels] = useState([]);
  const [result, setResult] = useState(null);
  const chosen = saved.providers.find(p => p.id === form.provider);

  const load = async ({ provider, key }) => {
    try {
      const { models: list } = await api.post('/settings/connections/ai/models', { provider, key });
      setModels(list);
      return { success: true, message: `Key works, ${list.length} models available` };
    } catch (err) {
      setModels([]);
      return { success: false, error: err.message };
    }
  };
  const save = (extra = {}) => run('save', async () => {
    setResult(null);
    const data = await api.put('/settings/connections/ai', { ...form, ...extra });
    onSaved(data);
    setForm({ ...form, key: '', provider: data.ai.provider, model: data.ai.model, writing: data.ai.writing });
    if (data.ai.provider) setResult(await load({ provider: data.ai.provider }));
  }, 'Settings saved');

  return (
    <form className="space-y-4" onSubmit={e => { e.preventDefault(); save(); }}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Field title="Platform">
          <select className="input-field" value={form.provider} onChange={e => {
            setForm({ ...form, provider: e.target.value, model: '', key: '' });
            setModels([]);
            setResult(null);
          }}>
            <option value="">Off</option>
            {saved.providers.map(p => <option key={p.id} value={p.id}>{p.label}{p.has_key ? ' (key saved)' : ''}</option>)}
          </select>
        </Field>
        {chosen && <Field title="API key" hint={chosen.has_key ? 'Leave empty to keep the saved key.' : 'From your account on that platform. It bills you for searches and tokens.'}>
          <input className="input-field" type="password" autoComplete="new-password" required={!chosen.has_key} placeholder={chosen.has_key ? '••••••••' : ''}
            value={form.key} onChange={e => setForm({ ...form, key: e.target.value })} />
        </Field>}
        {chosen && <Field title="Model">
          <select className="input-field" value={form.model} onChange={e => setForm({ ...form, model: e.target.value })}>
            <option value="">Default ({chosen.defaultModel})</option>
            {[...new Set([form.model, ...models])].filter(Boolean).map(m => <option key={m}>{m}</option>)}
          </select>
        </Field>}
      </div>
      {chosen && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={form.writing} onChange={e => setForm({ ...form, writing: e.target.checked })} />
          <span>Also use it to write emails and read replies<span className="block text-xs text-gray-500">Better text than the small model on your server. Lead details and replies are then sent to this platform.</span></span>
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" disabled={busy !== null}>{busy === 'save' ? 'Saving...' : 'Save and test'}</button>
        {chosen && <button type="button" className="btn-secondary" disabled={busy !== null || !(form.key || chosen.has_key)}
          onClick={() => run('models', async () => { setResult(await load(form)); })}>{busy === 'models' ? 'Loading...' : 'Load models'}</button>}
        {chosen?.has_key && <button type="button" className="btn-secondary" disabled={busy !== null} onClick={() => save({ remove_key: true, key: '' })}>Remove key</button>}
      </div>
      <TestResult result={result} />
    </form>
  );
}

function WhatsApp({ saved, onSaved }) {
  const { busy, run } = useAction();
  const [form, setForm] = useState({ ...saved, password: '' });
  const [result, setResult] = useState(null);
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const ready = saved.has_password && saved.accountSid && saved.from && saved.to;
  return (
    <form className="space-y-4" onSubmit={async e => {
      e.preventDefault();
      setResult(null);
      const data = await run('save', () => api.put('/settings/connections/whatsapp', form), 'Settings saved');
      if (data) { setForm({ ...data.whatsapp, password: '' }); onSaved(data); }
    }}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Field title="Your WhatsApp number" hint="With country code."><input className="input-field" type="tel" placeholder="+919876543210" value={form.to} onChange={set('to')} /></Field>
        <Field title="Sender number" hint="Your Twilio WhatsApp sender, or the sandbox number."><input className="input-field" type="tel" placeholder="+14155238886" value={form.from} onChange={set('from')} /></Field>
        <Field title="Account SID" hint="On the first page of the Twilio Console."><input className="input-field" autoComplete="off" placeholder="AC..." value={form.accountSid} onChange={set('accountSid')} /></Field>
        <Field title="Auth Token" hint={saved.has_password ? 'Leave empty to keep the saved token.' : 'Next to the Account SID.'}>
          <input className="input-field" type="password" autoComplete="new-password" placeholder={saved.has_password ? '••••••••' : ''} value={form.password} onChange={set('password')} />
        </Field>
        <Field title="Template SID (optional)" hint="Without an approved template, WhatsApp delivers only within 24 hours of your last message to the sender. {{1}} is the title, {{2}} the details. With the sandbox, use its Appointment Reminders template.">
          <input className="input-field" autoComplete="off" placeholder="HX..." value={form.contentSid} onChange={set('contentSid')} />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" disabled={busy !== null}>{busy === 'save' ? 'Saving...' : 'Save'}</button>
        <button type="button" className="btn-secondary" disabled={busy !== null || !ready} onClick={() => run('test', async () => {
          setResult(null);
          try {
            const sent = await api.post('/integrations/test/whatsapp');
            setResult({ ...sent, message: `Test message sent to ${saved.to}` });
          } catch (err) { setResult({ success: false, error: err.message }); }
        })}>{busy === 'test' ? 'Sending...' : 'Send test message'}</button>
      </div>
      <TestResult result={result} />
    </form>
  );
}

function OpenWa({ saved, onSaved }) {
  const { busy, run } = useAction();
  const [form, setForm] = useState({ ...saved, password: '' });
  const [result, setResult] = useState(null);
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  // The phone: null until asked. { ready, status, phone, qr }
  const [phone, setPhone] = useState(null);
  const [number, setNumber] = useState('');
  const [code, setCode] = useState('');
  const hasServer = saved.has_password && saved.url;
  const linking = phone && !phone.ready && phone.status !== 'not_connected' && phone.status !== 'disconnected';

  useEffect(() => {
    if (!hasServer) return undefined;
    let stop = false;
    api.get('/integrations/openwa/status').then(s => { if (!stop) setPhone(s); }).catch(() => {});
    return () => { stop = true; };
  }, [hasServer]);
  // While a phone is being linked the QR code changes every few seconds.
  useEffect(() => {
    if (!linking) return undefined;
    const timer = setInterval(() => api.get('/integrations/openwa/status').then(setPhone).catch(() => {}), 4000);
    return () => clearInterval(timer);
  }, [linking]);
  const step = (key, request, success) => run(key, async () => {
    setResult(null);
    try { setPhone(await request()); if (success) setCode(''); } catch (err) { setResult({ success: false, error: err.message }); }
  });

  const digits = phone?.phone ? String(phone.phone).replace(/\D/g, '') : '';

  return (
    <form className="space-y-4" onSubmit={async e => {
      e.preventDefault();
      setResult(null);
      const data = await run('save', () => api.put('/settings/connections/openwa', { message: form.message, auto: form.auto === true, daily: Number(form.daily) }), 'Settings saved');
      if (data) { setForm({ ...data.openwa, password: '' }); onSaved(data); }
    }}>
      <div className="rounded-lg border border-gray-200 dark:border-gray-700 p-4 space-y-3">
        <div>
          <h4 className="font-medium">Your WhatsApp number</h4>
          <p className="text-sm text-gray-500">Messages go to businesses from your own WhatsApp number, so they can reply to you directly.</p>
        </div>
        {!hasServer ? (
          <p className="text-sm text-gray-500">WhatsApp is not switched on for this server yet. Whoever runs the server sets OPENWA_URL and OPENWA_API_KEY on the backend once. After that you only scan a QR code here.</p>
        ) : phone?.ready ? (
          <>
            <span className="badge badge-green">Connected</span>
            <p className="text-sm">{digits ? `Sending from +${digits}. ` : ''}Keep WhatsApp installed on that phone; removing this linked device there stops the messages.</p>
            <button type="button" className="btn-secondary" disabled={busy !== null}
              onClick={() => step('unlink', () => api.post('/integrations/openwa/disconnect'), true)}>{busy === 'unlink' ? 'Disconnecting...' : 'Disconnect'}</button>
          </>
        ) : (
          <>
            <button type="button" className="btn-primary" disabled={busy !== null}
              onClick={() => step('connect', () => api.post('/integrations/openwa/connect'), true)}>
              {busy === 'connect' ? 'Starting...' : linking ? 'Start again' : 'Connect WhatsApp'}
            </button>
            {linking && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                <div className="space-y-2">
                  <p className="font-medium">Scan the QR code</p>
                  <p className="text-gray-500">On the phone: WhatsApp &gt; Settings &gt; Linked devices &gt; Link a device.</p>
                  {phone.qr
                    ? <img src={phone.qr} alt="QR code to link WhatsApp" className="w-56 h-56 bg-white p-2 rounded" />
                    : <p className="text-gray-400">{phone.status === 'authenticating' ? 'Scanned. Finishing...' : 'Getting the QR code, a few seconds...'}</p>}
                </div>
                <div className="space-y-2">
                  <p className="font-medium">Or type a code on the phone</p>
                  <p className="text-gray-500">On the phone: Linked devices &gt; Link a device &gt; Link with phone number instead.</p>
                  <div className="flex gap-2">
                    <input className="input-field" type="tel" placeholder="+919876543210" aria-label="Phone number of this WhatsApp" value={number} onChange={e => setNumber(e.target.value)} />
                    <button type="button" className="btn-secondary whitespace-nowrap" disabled={busy !== null || !number.trim()} onClick={() => run('code', async () => {
                      setResult(null);
                      try { setCode((await api.post('/integrations/openwa/pairing-code', { phone: number })).code); } catch (err) { setResult({ success: false, error: err.message }); }
                    })}>{busy === 'code' ? 'Asking...' : 'Get code'}</button>
                  </div>
                  {code && <p className="text-2xl font-mono tracking-widest">{code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code}</p>}
                </div>
              </div>
            )}
          </>
        )}
        <TestResult result={result} />
        <div className="text-sm text-gray-500 space-y-1">
          <p className="font-medium text-gray-700 dark:text-gray-300">Good to know before you connect</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>This links your number like WhatsApp Web does. It is not the official WhatsApp Business API, and WhatsApp can restrict numbers that send a lot of automated messages.</li>
            <li>These businesses did not ask for a message. Keep the number per day low, and use a number you can afford to lose. A number that has been on WhatsApp for a while is safer than a new SIM.</li>
            <li>Emails keep going out as before.</li>
          </ul>
        </div>
      </div>

      {hasServer && (
        <>
          <Field title="Message" hint="Leave empty and the AI writes a different message for each business, from what it learned about them, like the emails. Write your own text here to send the same one to everybody; {company} becomes the business name.">
            <textarea className="input-field" rows={3} maxLength={1000} value={form.message} onChange={set('message')} />
          </Field>
          <Field title="Messages per day" hint="For automatic sending. Start with 5 to 10."><input className="input-field w-24" type="number" min="1" max="50" required value={form.daily} onChange={set('daily')} /></Field>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={form.auto === true} onChange={set('auto')} />
            <span>Send automatically after the first email
              <span className="block text-xs text-gray-500">One message every ten minutes at most, in the sending hours, to businesses that got the first email and have a phone number on WhatsApp. Off: you send with the button on a lead.</span>
            </span>
          </label>
        </>
      )}

      {hasServer && <button className="btn-primary" disabled={busy !== null}>{busy === 'save' ? 'Saving...' : 'Save'}</button>}
    </form>
  );
}

function AlertAddresses({ saved, onSaved }) {
  const { busy, run } = useAction();
  return (
    <Section busy={busy} initial={saved} onSave={async f => {
      const data = await run('save', () => api.put('/settings/connections/notifications', f), 'Settings saved');
      if (data) onSaved(data);
    }}>
      {(f, set) => (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field title="Email 1"><input className="input-field" type="email" value={f.email1} onChange={set('email1')} /></Field>
          <Field title="Email 2 (optional)"><input className="input-field" type="email" value={f.email2} onChange={set('email2')} /></Field>
        </div>
      )}
    </Section>
  );
}

function Connections() {
  const { data, error, refetch } = useApi('/settings/connections');
  const [updated, setUpdated] = useState(null);
  const c = updated || data;
  if (error) return <ErrorBanner error={error} onRetry={refetch} />;
  if (!c) return <p className="text-sm text-gray-500">Loading...</p>;
  const block = (title, hint, children) => (
    <section className="space-y-4 pb-8 border-b border-gray-200 dark:border-gray-700 last:border-0 last:pb-0">
      <div>
        <h3 className="text-lg font-semibold">{title}</h3>
        <p className="text-sm text-gray-500">{hint}</p>
      </div>
      {children}
    </section>
  );
  return (
    <div className="space-y-8">
      {!window.isSecureContext && (
        <p role="alert" className="text-sm rounded-lg p-3 bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300">
          This page is not using HTTPS, so passwords and keys you type here can be read on the way to the server. Set up HTTPS before entering them.
        </p>
      )}
      {block('Outgoing mail (SMTP)', 'Sends your approved emails and the alerts.', <MailServer type="smtp" saved={c.smtp} onSaved={setUpdated} />)}
      {block('Incoming mail (IMAP)', 'Reads replies to your emails. Other mail is left alone.', <MailServer type="imap" saved={c.imap} onSaved={setUpdated} />)}
      {block('Alert addresses', 'Who gets alerts and the daily report.', <AlertAddresses saved={c.notifications} onSaved={setUpdated} />)}
      {block('WhatsApp alerts (Twilio)', 'Messages you when a meeting is requested, confirmed or cancelled, and when something urgent breaks.', <WhatsApp saved={c.whatsapp} onSaved={setUpdated} />)}
      {block('WhatsApp to leads', 'Sends one WhatsApp message to a business that got your first email. Free: it uses your own number.', <OpenWa saved={c.openwa} onSaved={setUpdated} />)}
      {block('AI platform with web search', 'Finds leads on the internet for the locations you set under Leads.', <AiPlatform saved={c.ai} onSaved={setUpdated} />)}
      {block('AI on your server (Ollama)', 'Writes the drafts and reads the replies, free of charge. It cannot search the web.', <OllamaModel saved={c.ollama} onSaved={setUpdated} />)}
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
              <Field title="Company name" hint="Leave empty if you work alone as a freelancer. Emails are then written as &quot;I&quot;, with no company mentioned."><input className="input-field" value={f.name} onChange={set('name')} /></Field>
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
              start: s.working_hours?.start || '09:00', end: s.working_hours?.end || '18:00', timezone: s.working_hours?.timezone || 'UTC', days: s.working_hours?.days || [1, 2, 3, 4, 5], rounds: s.working_hours?.rounds ?? '',
              f1: s.follow_up_intervals?.follow_up_1 ?? 3, f2: s.follow_up_intervals?.follow_up_2 ?? 7, f3: s.follow_up_intervals?.follow_up_3 ?? 14,
            }}
            onSave={f => save({
              daily_email_limit: Number(f.daily), per_domain_hourly_limit: Number(f.domain), auto_send_enabled: f.auto,
              working_hours: { ...s.working_hours, start: f.start, end: f.end, timezone: f.timezone, days: f.days, rounds: f.rounds === '' ? undefined : Number(f.rounds) },
              follow_up_intervals: { follow_up_1: Number(f.f1), follow_up_2: Number(f.f2), follow_up_3: Number(f.f3) },
            })}>
            {(f, set, setForm) => <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field title="Emails per day"><input className="input-field" type="number" min="0" required value={f.daily} onChange={set('daily')} /></Field>
                <Field title="Emails per domain per hour"><input className="input-field" type="number" min="0" required value={f.domain} onChange={set('domain')} /></Field>
                <Field title="Send from"><input className="input-field" type="time" required value={f.start} onChange={set('start')} /></Field>
                <Field title="Send until"><input className="input-field" type="time" required value={f.end} onChange={set('end')} /></Field>
                <Field title="Sending rounds per day" hint="Leave empty to send every hour: the day's emails are spread evenly over the hours between the two times. Nothing is sent on 24 to 26 December, 31 December and 1 January."><input className="input-field" type="number" min="1" max="24" placeholder="Every hour" value={f.rounds} onChange={set('rounds')} /></Field>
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
              source: s.lead_discovery_config?.source || 'openstreetmap', businesses: toLines(s.lead_discovery_config?.businesses),
              areas: toLines(s.lead_discovery_config?.areas), categories: toLines(s.lead_discovery_config?.categories), limit: s.lead_discovery_config?.limit ?? 25,
              auto: s.lead_discovery_config?.auto === true,
            }}
            onSave={f => save({
              target_industries: fromLines(f.industries), target_locations: fromLines(f.locations),
              lead_discovery_config: { enabled: f.enabled, source: f.source, businesses: fromLines(f.businesses), areas: fromLines(f.areas), categories: fromLines(f.categories), limit: Number(f.limit), auto: f.auto },
            })}>
            {(f, set) => <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field title="Target industries" hint="One per line. Other industries are not emailed automatically. Empty: all are accepted."><textarea className="input-field" rows={4} value={f.industries} onChange={set('industries')} /></Field>
                <Field title="Target cities or countries" hint="One per line. Other places are not emailed automatically. Empty: all are accepted."><textarea className="input-field" rows={4} value={f.locations} onChange={set('locations')} /></Field>
              </div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.enabled} onChange={set('enabled')} /> Find new leads automatically every day</label>
              <Field title="Search with">
                <select className="input-field" value={f.source} onChange={set('source')}>
                  <option value="ai">AI web search (needs a key under Connections)</option>
                  <option value="openstreetmap">OpenStreetMap (free)</option>
                  <option value="both">Both</option>
                </select>
              </Field>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field title="Locations" hint={f.source === 'ai' ? 'One per line, e.g. Munich, Germany.' : 'City or region names as written locally, one per line, e.g. München.'}><textarea className="input-field" rows={4} value={f.areas} onChange={set('areas')} /></Field>
                {f.source !== 'openstreetmap' && <Field title="Types of business" hint="One category per line, in your own words, e.g. Beauty: salons, gyms, yoga studios. Each search takes one line per location, in turn."><textarea className="input-field" rows={4} value={f.businesses} onChange={set('businesses')} /></Field>}
                {f.source !== 'ai' && <Field title="OpenStreetMap categories" hint="Tags, one per line, e.g. shop=furniture or craft=carpenter."><textarea className="input-field" rows={4} value={f.categories} onChange={set('categories')} /></Field>}
              </div>
              {f.source !== 'openstreetmap' && <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={f.auto} onChange={set('auto')} />
                <span>Choose new locations and types of business by itself
                  <span className="block text-xs text-gray-500">When a day's search finds fewer new businesses than your daily email limit, the AI adds two locations and one type of business to the lists above, like the ones that worked best so far. Each search then takes five locations, in turn. You can remove any line.</span>
                </span>
              </label>}
              <Field title="Leads per location and run" hint="AI search finds at most 25."><input className="input-field w-24" type="number" min="1" max="200" required value={f.limit} onChange={set('limit')} /></Field>
            </>}
          </Section>
        )}

        {s && tab === 'notifications' && (
          <Section busy={busy} initial={Object.fromEntries(NOTIFICATIONS.map(n => [n, s.notification_preferences?.[n] !== false]))}
            onSave={f => save({ notification_preferences: f })}>
            {(f, set) => <>
              <p className="text-sm text-gray-500">Emailed to the alert addresses under Connections. Meetings and errors also go to WhatsApp if it is set up.</p>
              {NOTIFICATIONS.map(n => <label key={n} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f[n]} onChange={set(n)} /> {label(n)}</label>)}
            </>}
          </Section>
        )}
      </div>
    </div>
  );
}
