import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Navigate } from 'react-router-dom';
import AppShell from '../layouts/AppShell';
import AppLoadingFallback from '../shared/components/AppLoadingFallback';
import { loadMonitorView } from './route-preload';

const ConnectionsView = lazy(() => import('../views/ConnectionsView'));
const SFTPView = lazy(() => import('../views/SFTPView'));
const MonitorView = lazy(loadMonitorView);
const SettingsView = lazy(() => import('../views/SettingsView'));

function withRouteFallback(element: ReactNode) {
  return <Suspense fallback={<AppLoadingFallback />}>{element}</Suspense>;
}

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
        element: withRouteFallback(<ConnectionsView />),
      },
      {
        path: 'sftp',
        element: withRouteFallback(<SFTPView />),
      },
      {
        path: 'monitor',
        element: withRouteFallback(<MonitorView />),
      },
      {
        path: 'snippets',
        element: <Navigate to="/connections" replace />,
      },
      {
        path: 'settings',
        element: withRouteFallback(<SettingsView />),
      },
    ],
  },
]);

export default router;
