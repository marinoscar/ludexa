import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';

import App from './App';
import { setupSlices } from './slices/manifest';
import { ThemeRoot } from './theme';
// The bundled brand fonts (Bricolage Grotesque, DM Sans): no font comes from the network.
import './theme/fonts';

// Each enabled optional slice configures itself once, before the first render
// (the notification client, the link renderers, the Android launch capture).
setupSlices();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* The Ludexa theme root: the light / dark / system choice (kept on this device), MUI's theme and the baseline. */}
    <ThemeRoot>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ThemeRoot>
  </StrictMode>,
);
