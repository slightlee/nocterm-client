import { createBrowserRouter, Navigate } from 'react-router-dom';
import AppShell from '../layouts/AppShell';
import { ConnectionsView, SFTPView, MonitorView, SnippetsView, SettingsView } from '../views';

const router = createBrowserRouter([
  {
    path: '/',
    element: <AppShell />,
    children: [
      {
        index: true,
        element: <Navigate to="/connections" replace />,
      },
      {
        path: 'connections',
        element: <ConnectionsView />,
      },
      {
        path: 'sftp',
        element: <SFTPView />,
      },
      {
        path: 'monitor',
        element: <MonitorView />,
      },
      {
        path: 'snippets',
        element: <SnippetsView />,
      },
      {
        path: 'settings',
        element: <SettingsView />,
      },
    ],
  },
]);

export default router;
