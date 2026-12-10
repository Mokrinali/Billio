import '@fontsource/noto-sans/400.css';
import '@fontsource/noto-sans/500.css';
import '@fontsource/noto-sans/600.css';
import '@fontsource/noto-sans/700.css';
import '@fontsource/noto-sans-georgian/400.css';
import '@fontsource/noto-sans-georgian/500.css';
import '@fontsource/noto-sans-georgian/600.css';
import '@fontsource/noto-sans-georgian/700.css';
import '@fontsource/space-grotesk/700.css';
import './styles/tokens.css';
import './styles/base.css';
import './components/components.css';
import './styles/utilities.css';
import './layout/layout.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { App } from './App.tsx';
import { CompanyProvider } from './CompanyContext.tsx';

// The title bar (desktop window, browser tab) tells which version is running.
document.title = `Billio ${__APP_VERSION__}`;

// A data router (not BrowserRouter) so pages can block navigation while they hold unsaved edits.
// The app keeps its own <Routes>, nested under one catch-all route.
const router = createBrowserRouter([
  {
    path: '*',
    element: (
      <CompanyProvider>
        <App />
      </CompanyProvider>
    ),
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
