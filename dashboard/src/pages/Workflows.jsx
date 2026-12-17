import { Workflow, ExternalLink } from 'lucide-react';

const workflows = [
  { id: '01', name: 'Lead Discovery', trigger: 'Schedule (Daily)', desc: 'Discovers businesses from public sources' },
  { id: '02', name: 'Lead Qualification', trigger: 'Webhook', desc: 'Scores and qualifies discovered leads' },
  { id: '03', name: 'Business Website Research', trigger: 'Webhook', desc: 'Researches lead websites via Ollama' },
  { id: '04', name: 'Email Discovery', trigger: 'Webhook', desc: 'Finds public business contact emails' },
  { id: '05', name: 'Email Verification', trigger: 'Webhook', desc: 'Validates discovered emails (MX, DNS)' },
  { id: '06', name: 'AI Email Generation', trigger: 'Webhook', desc: 'Generates personalized emails via Ollama' },
  { id: '07', name: 'Email Approval', trigger: 'Webhook', desc: 'Processes email approvals' },
  { id: '08', name: 'SMTP Email Sending', trigger: 'Webhook', desc: 'Sends approved emails via SMTP' },
  { id: '09', name: 'Follow-up Scheduler', trigger: 'Schedule (Hourly)', desc: 'Checks and processes due follow-ups' },
  { id: '10', name: 'IMAP Reply Detection', trigger: 'Schedule (5 min)', desc: 'Polls IMAP for new replies' },
  { id: '11', name: 'Reply Classification', trigger: 'Webhook', desc: 'Classifies replies via Ollama AI' },
  { id: '12', name: 'Meeting Detection', trigger: 'Webhook', desc: 'Detects meeting intent in replies' },
  { id: '13', name: 'Meeting Confirmation', trigger: 'Webhook', desc: 'Processes meeting confirmations' },
  { id: '14', name: 'Admin Notifications', trigger: 'Webhook', desc: 'Sends notifications to admin emails' },
  { id: '15', name: 'CRM Synchronization', trigger: 'Schedule (15 min)', desc: 'Syncs workflow data to CRM database' },
  { id: '16', name: 'Error Monitoring', trigger: 'Error Trigger', desc: 'Monitors and reports workflow errors' },
  { id: '17', name: 'Daily Performance Report', trigger: 'Schedule (Daily)', desc: 'Generates daily performance summary' },
];

export default function Workflows() {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">Workflow Monitoring</h2>
          <p className="text-sm text-gray-500">{workflows.length} n8n workflows configured</p>
        </div>
        <a href="https://n8n.sukeerat.com" target="_blank" rel="noopener noreferrer"
          className="btn-secondary flex items-center gap-2 text-sm">
          Open n8n <ExternalLink size={14} />
        </a>
      </div>

      <div className="grid gap-3">
        {workflows.map(w => (
          <div key={w.id} className="card p-4 flex items-center justify-between">
            <div className="flex items-center gap-4">
              <div className="w-10 h-10 bg-primary-50 dark:bg-primary-900/30 rounded-lg flex items-center justify-center">
                <span className="text-sm font-bold text-primary-600">{w.id}</span>
              </div>
              <div>
                <p className="font-medium text-sm">{w.name}</p>
                <p className="text-xs text-gray-500">{w.desc}</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="badge badge-blue text-xs">{w.trigger}</span>
              <span className="badge badge-gray text-xs">JSON Ready</span>
            </div>
          </div>
        ))}
      </div>

      <div className="card p-4">
        <p className="text-sm text-gray-500">
          Workflow JSON files are located in <code className="bg-gray-100 dark:bg-gray-700 px-1 rounded">n8n/workflows/</code>.
          Import them into your n8n instance at <a href="https://n8n.sukeerat.com" target="_blank" rel="noopener noreferrer" className="text-primary-600 hover:underline">n8n.sukeerat.com</a> and configure credentials.
        </p>
      </div>
    </div>
  );
}
