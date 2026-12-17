import { useState, useEffect } from 'react';
import { useApi } from '../hooks/useApi';
import api from '../utils/api';
import { Save, TestTube, CheckCircle2, XCircle } from 'lucide-react';

export default function Settings() {
  const [tab, setTab] = useState('smtp');
  const [settings, setSettings] = useState({});
  const [saving, setSaving] = useState(false);
  const [testResults, setTestResults] = useState({});

  const { data } = useApi('/settings');

  useEffect(() => {
    if (data?.settings) {
      setSettings(data.settings);
    }
  }, [data]);

  const saveSettings = async (updates) => {
    setSaving(true);
    try {
      await api.put('/settings', { settings: updates });
      alert('Settings saved');
    } catch (err) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  };

  const testIntegration = async (type) => {
    setTestResults(prev => ({ ...prev, [type]: { loading: true } }));
    try {
      const result = await api.post(`/integrations/test/${type}`);
      setTestResults(prev => ({ ...prev, [type]: result }));
    } catch (err) {
      setTestResults(prev => ({ ...prev, [type]: { success: false, error: err.message } }));
    }
  };

  const tabs = [
    { id: 'smtp', label: 'SMTP' },
    { id: 'imap', label: 'IMAP' },
    { id: 'ai', label: 'AI Model' },
    { id: 'notifications', label: 'Notifications' },
    { id: 'email', label: 'Email Settings' },
    { id: 'security', label: 'Security' },
  ];

  return (
    <div className="space-y-4">
      <h2 className="text-2xl font-bold">Settings</h2>

      <div className="flex gap-2 border-b border-gray-200 dark:border-gray-700">
        {tabs.map(t => (
          <button key={t.id} onClick={() => setTab(t.id)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
              tab === t.id ? 'border-primary-600 text-primary-600' : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="card p-6">
        {tab === 'smtp' && (
          <div className="space-y-4">
            <h3 className="font-semibold">SMTP Configuration</h3>
            <p className="text-sm text-gray-500">Configure your outgoing email server. Settings are stored in the .env file.</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">SMTP Host</label>
                <input className="input-field" placeholder="smtp.example.com" disabled value="Configured in .env" />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">SMTP Port</label>
                <input className="input-field" placeholder="587" disabled value="Configured in .env" />
              </div>
            </div>
            <div className="flex gap-3">
              <button onClick={() => testIntegration('smtp')} className="btn-secondary flex items-center gap-2">
                <TestTube size={16} /> Test Connection
              </button>
              {testResults.smtp && (
                <div className={`flex items-center gap-2 text-sm ${testResults.smtp.success ? 'text-green-600' : 'text-red-600'}`}>
                  {testResults.smtp.loading ? 'Testing...' :
                   testResults.smtp.success ? <><CheckCircle2 size={16} /> Connected</> :
                   <><XCircle size={16} /> {testResults.smtp.error}</>}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'imap' && (
          <div className="space-y-4">
            <h3 className="font-semibold">IMAP Configuration</h3>
            <p className="text-sm text-gray-500">Configure incoming email monitoring. Settings are stored in the .env file.</p>
            <div className="flex gap-3">
              <button onClick={() => testIntegration('imap')} className="btn-secondary flex items-center gap-2">
                <TestTube size={16} /> Test Connection
              </button>
              {testResults.imap && (
                <div className={`flex items-center gap-2 text-sm ${testResults.imap.success ? 'text-green-600' : 'text-red-600'}`}>
                  {testResults.imap.success ? <><CheckCircle2 size={16} /> Connected</> :
                   <><XCircle size={16} /> {testResults.imap.error}</>}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'ai' && (
          <div className="space-y-4">
            <h3 className="font-semibold">AI Model Configuration</h3>
            <p className="text-sm text-gray-500">Ollama local AI settings</p>
            <div className="flex gap-3">
              <button onClick={() => testIntegration('ollama')} className="btn-secondary flex items-center gap-2">
                <TestTube size={16} /> Test Ollama
              </button>
              {testResults.ollama && (
                <div className={`flex items-center gap-2 text-sm ${testResults.ollama.success ? 'text-green-600' : 'text-red-600'}`}>
                  {testResults.ollama.success ? <><CheckCircle2 size={16} /> Model: {testResults.ollama.model}</> :
                   <><XCircle size={16} /> {testResults.ollama.error}</>}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'notifications' && (
          <div className="space-y-4">
            <h3 className="font-semibold">Notification Settings</h3>
            <p className="text-sm text-gray-500">Configure admin notification emails (set in .env as NOTIFY_EMAIL_1 and NOTIFY_EMAIL_2)</p>
            <div className="text-sm text-gray-600">
              <p>Notifications are sent for: positive replies, meeting requests, meeting confirmations, bounces, workflow errors, and daily reports.</p>
            </div>
          </div>
        )}

        {tab === 'email' && (
          <div className="space-y-4">
            <h3 className="font-semibold">Email Campaign Settings</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Daily Send Limit</label>
                <input className="input-field" type="number" defaultValue={settings.daily_email_limit || 50}
                  onBlur={e => saveSettings({ daily_email_limit: parseInt(e.target.value) })} />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Per-Domain Hourly Limit</label>
                <input className="input-field" type="number" defaultValue={settings.per_domain_hourly_limit || 5}
                  onBlur={e => saveSettings({ per_domain_hourly_limit: parseInt(e.target.value) })} />
              </div>
            </div>
            <div>
              <label className="flex items-center gap-2">
                <input type="checkbox" className="rounded" defaultChecked={settings.auto_send_enabled === 'true' || settings.auto_send_enabled === true}
                  onChange={e => saveSettings({ auto_send_enabled: e.target.checked })} />
                <span className="text-sm">Enable automatic sending (bypasses approval queue)</span>
              </label>
              <p className="text-xs text-red-500 mt-1">Warning: Enable only after thorough testing</p>
            </div>
          </div>
        )}

        {tab === 'security' && (
          <div className="space-y-4">
            <h3 className="font-semibold">Security Settings</h3>
            <p className="text-sm text-gray-500">Security configurations are managed via environment variables for safety.</p>
            <ul className="text-sm text-gray-600 space-y-2">
              <li>- JWT authentication enabled</li>
              <li>- bcrypt password hashing (12 rounds)</li>
              <li>- CORS restricted to configured origin</li>
              <li>- Helmet security headers active</li>
              <li>- API rate limiting enabled</li>
              <li>- SQL injection protection via parameterized queries</li>
              <li>- Webhook authentication via secret header</li>
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
