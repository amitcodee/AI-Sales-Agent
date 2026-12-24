import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard, Users, Building2, Search, Mail, CheckSquare,
  Send, Clock, Inbox, CalendarDays, BarChart3, Settings, Activity,
  Workflow, Shield, X
} from 'lucide-react';

const navItems = [
  { label: 'Dashboard', path: '/', icon: LayoutDashboard },
  { label: 'Leads', path: '/leads', icon: Building2 },
  { label: 'Contacts', path: '/contacts', icon: Users },
  { label: 'Research', path: '/research', icon: Search },
  { label: 'Campaigns', path: '/campaigns', icon: Mail },
  { label: 'Approval Queue', path: '/approval', icon: CheckSquare },
  { label: 'Follow-ups', path: '/followups', icon: Clock },
  { label: 'Reply Inbox', path: '/replies', icon: Inbox },
  { label: 'Meetings', path: '/meetings', icon: CalendarDays },
  { label: 'Analytics', path: '/analytics', icon: BarChart3 },
  { label: 'Activity Log', path: '/activity', icon: Activity },
  { label: 'Workflows', path: '/workflows', icon: Workflow },
  { label: 'Settings', path: '/settings', icon: Settings },
];

export default function Sidebar({ open, onClose }) {
  return (
    <>
      {/* Mobile overlay */}
      {open && (
        <div className="fixed inset-0 bg-black/50 z-40 lg:hidden" onClick={onClose} />
      )}

      <aside className={`
        fixed lg:static inset-y-0 left-0 z-50
        w-64 bg-white dark:bg-gray-800 border-r border-gray-200 dark:border-gray-700
        transform transition-transform duration-200 ease-in-out
        ${open ? 'translate-x-0' : '-translate-x-full lg:translate-x-0 lg:w-20'}
        flex flex-col
      `}>
        {/* Logo */}
        <div className="h-16 flex items-center justify-between px-4 border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-primary-600 rounded-lg flex items-center justify-center text-white font-bold text-sm">
              SA
            </div>
            {open && <span className="font-semibold text-sm">Sales Agent</span>}
          </div>
          <button onClick={onClose} className="lg:hidden p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700">
            <X size={18} />
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-1">
          {navItems.map(item => (
            <NavLink
              key={item.path}
              to={item.path}
              onClick={() => { if (window.innerWidth < 1024) onClose(); }}
              title={item.label}
              className={({ isActive }) => `
                flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors
                ${isActive
                  ? 'bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-400'
                  : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700/50'}
              `}
            >
              <item.icon size={20} />
              {open && <span>{item.label}</span>}
            </NavLink>
          ))}
        </nav>

        {/* Footer */}
        <div className="p-4 border-t border-gray-200 dark:border-gray-700">
          {open && (
            <p className="text-xs text-gray-400 text-center">AI Sales Agent v1.0</p>
          )}
        </div>
      </aside>
    </>
  );
}
