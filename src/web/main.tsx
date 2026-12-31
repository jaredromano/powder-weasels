import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { Shell } from './components/Shell.tsx';
import { watchInstallPrompt } from './lib/install-prompt.ts';
import { MeProvider } from './lib/me.tsx';
import { NotificationsProvider } from './lib/notifications.tsx';
import { serviceWorker } from './lib/push.ts';
import { CrashPage } from './pages/CrashPage.tsx';
import { DetailPage } from './pages/detail/DetailPage.tsx';
import { ListPage } from './pages/ListPage.tsx';
import { NotFoundPage } from './pages/NotFoundPage.tsx';
import { MembersPage } from './pages/settings/MembersPage.tsx';
import { SettingsPage } from './pages/settings/SettingsPage.tsx';
import { WhosInPage } from './pages/WhosInPage.tsx';
import './styles.css';

watchInstallPrompt();
if ('serviceWorker' in navigator) {
  serviceWorker().catch((error) => console.error('service worker failed to start', error));
}

const router = createBrowserRouter([
  {
    element: <Shell />,
    errorElement: <CrashPage />,
    children: [
      { path: '/', element: <ListPage /> },
      { path: '/m/:id', element: <DetailPage /> },
      { path: '/whos-in', element: <WhosInPage /> },
      { path: '/settings', element: <SettingsPage /> },
      { path: '/settings/members', element: <MembersPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MeProvider>
      <NotificationsProvider>
        <RouterProvider router={router} />
      </NotificationsProvider>
    </MeProvider>
  </StrictMode>,
);
