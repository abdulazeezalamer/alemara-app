import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { installNativeAppBehaviour } from './utils/nativeFeel';
import { startUsageReports } from './usage/report';

installNativeAppBehaviour();
// Errors and Firebase counts go to the Hub (and the admin's charts / the bot's summary).
startUsageReports();

if (import.meta.env.DEV && 'serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((registrations) => {
    for (const registration of registrations) {
      registration.unregister().catch(() => {});
    }
  });
}

createRoot(document.getElementById('root')!).render(<App />);
