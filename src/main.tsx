import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { PrintCopiesHost } from './components/PrintCopiesHost';
import { AppCrashScreen } from './components/AppCrashScreen';
import { DateRangeProvider } from './contexts/DateRangeContext';
import { isTauri } from './lib/desktop/isTauri';
import { installDesktopShims } from './lib/desktop/shims';
import { startUpdateScheduler } from './lib/desktop/updater';
import { initNativeApp } from './lib/android/native';
import { installSearchDropdowns } from './lib/searchDropdowns';
import './index.css';
import './animations.css';
import './glass-theme.css';
import './segments.css';

// Desktop shell only: install compatibility shims (popups/print/downloads) before
// any application code can open one, brand the window, and start update checks.
// None of this runs — or changes anything — in the deployed web app.
if (isTauri()) {
  document.title = 'Argus BI';
  installDesktopShims();
  startUpdateScheduler();
}

// Every <select> and <input list> opens the same search-and-pick box
installSearchDropdowns();

// Android app only: back button, phone styles (does nothing on the website)
void initNativeApp();


// After a new deployment the old hashed files are gone, so a tab left open from before cannot load a
// lazily imported module (e.g. the PDF library). Reload once to pick up the new version.
window.addEventListener('vite:preloadError', (e) => {
  try {
    if (sessionStorage.getItem('argus.preloadReload') === '1') return;
    sessionStorage.setItem('argus.preloadReload', '1');
  } catch { /* reload anyway */ }
  e.preventDefault();
  window.location.reload();
});
window.addEventListener('load', () => { try { setTimeout(() => sessionStorage.removeItem('argus.preloadReload'), 10000); } catch { /* ignore */ } });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DateRangeProvider>
      <AppCrashScreen>
        <App />
      </AppCrashScreen>
      <PrintCopiesHost />
    </DateRangeProvider>
  </StrictMode>
);
