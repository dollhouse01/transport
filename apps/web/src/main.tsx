import '@fontsource-variable/bricolage-grotesque/opsz.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, MemoryRouter } from 'react-router';
import { App } from './App';
import { makeClient } from './state/session';
import './styles.css';

// The preview is shown inside another page, where it can't change the address.
const Router = import.meta.env.VITE_ROUTER === 'memory' ? MemoryRouter : BrowserRouter;
// The finished HTML from the build is replaced, not taken over: it can't know today's date or who is signed in.
createRoot(document.getElementById('root')!).render(<StrictMode><Router><App client={makeClient()} /></Router></StrictMode>);
