import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './hooks/useApi';
import Layout from './components/Layout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Leads from './pages/Leads';
import Contacts from './pages/Contacts';
import Research from './pages/Research';
import Campaigns from './pages/Campaigns';
import Approval from './pages/Approval';
import Followups from './pages/Followups';
import Replies from './pages/Replies';
import Meetings from './pages/Meetings';
import Analytics from './pages/Analytics';
import Activity from './pages/Activity';
import Workflows from './pages/Workflows';
import Settings from './pages/Settings';
import LeadDetail from './pages/LeadDetail';
import Notifications from './pages/Notifications';
import { ToastProvider } from './components/Toast';

function ProtectedRoute({ children, user }) {
  if (!user) return <Navigate to="/login" replace />;
  return children;
}

export default function App() {
  const { user, loading, login, logout } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900">
        <div className="text-center">
          <div className="w-12 h-12 bg-primary-600 rounded-xl mx-auto mb-3 animate-pulse" />
          <p className="text-gray-500 text-sm">Loading...</p>
        </div>
      </div>
    );
  }

  return (
    <ToastProvider>
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login onLogin={login} />} />

        <Route element={
          <ProtectedRoute user={user}>
            <Layout user={user} onLogout={logout} />
          </ProtectedRoute>
        }>
          <Route path="/" element={<Dashboard />} />
          <Route path="/leads" element={<Leads />} />
          <Route path="/leads/:id" element={<LeadDetail />} />
          <Route path="/contacts" element={<Contacts />} />
          <Route path="/research" element={<Research />} />
          <Route path="/campaigns" element={<Campaigns />} />
          <Route path="/approval" element={<Approval />} />
          <Route path="/followups" element={<Followups />} />
          <Route path="/replies" element={<Replies />} />
          <Route path="/meetings" element={<Meetings />} />
          <Route path="/analytics" element={<Analytics />} />
          <Route path="/activity" element={<Activity />} />
          <Route path="/workflows" element={<Workflows />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/notifications" element={<Notifications />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
    </ToastProvider>
  );
}
