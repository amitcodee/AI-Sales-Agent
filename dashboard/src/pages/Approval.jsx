import { useApi } from '../hooks/useApi';
import api from '../utils/api';
import { CheckSquare, X, Eye } from 'lucide-react';

export default function Approval() {
  const { data, loading, refetch } = useApi('/campaigns/queue/approval');
  const campaigns = data?.campaigns || [];

  const handleApprove = async (id) => {
    try {
      await api.put(`/campaigns/${id}/approve`);
      refetch();
    } catch (err) {
      alert(err.message);
    }
  };

  const handleReject = async (id) => {
    try {
      await api.put(`/campaigns/${id}/cancel`);
      refetch();
    } catch (err) {
      alert(err.message);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl font-bold">Approval Queue</h2>
        <p className="text-sm text-gray-500">{campaigns.length} campaigns awaiting approval</p>
      </div>

      {loading ? (
        <div className="text-center py-8 text-gray-400">Loading...</div>
      ) : campaigns.length === 0 ? (
        <div className="card p-12 text-center">
          <CheckSquare size={48} className="mx-auto text-gray-300 mb-4" />
          <p className="text-gray-500">No campaigns pending approval</p>
          <p className="text-sm text-gray-400 mt-1">All clear! New campaigns will appear here when generated.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {campaigns.map(c => (
            <div key={c.id} className="card p-6">
              <div className="flex items-start justify-between mb-4">
                <div>
                  <h3 className="font-semibold">{c.company_name || 'Unknown Company'}</h3>
                  <p className="text-sm text-gray-500">To: {c.contact_name || c.contact_email}</p>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => handleApprove(c.id)} className="btn-primary flex items-center gap-1 text-xs py-1.5">
                    <CheckSquare size={14} /> Approve
                  </button>
                  <button onClick={() => handleReject(c.id)} className="btn-danger flex items-center gap-1 text-xs py-1.5">
                    <X size={14} /> Reject
                  </button>
                </div>
              </div>

              {c.subject && (
                <div className="bg-gray-50 dark:bg-gray-700/50 rounded-lg p-4">
                  <p className="text-sm font-medium mb-2">Subject: {c.subject}</p>
                  <div className="text-sm text-gray-600 dark:text-gray-300 whitespace-pre-wrap">
                    {c.body || 'No email body generated yet'}
                  </div>
                </div>
              )}

              <div className="flex items-center gap-4 mt-3 text-xs text-gray-400">
                <span>Created: {new Date(c.created_at).toLocaleString()}</span>
                <span>Template: {c.service_template || 'General'}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
