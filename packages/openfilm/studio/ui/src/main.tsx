import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { FocusNav } from './components/FocusNav';
import { SignInDialog } from './components/SignInDialog';
import './globals.css';
import { applyStudioHost } from './lib/host';

applyStudioHost();

createRoot(document.getElementById('root')!).render(<StrictMode><FocusNav /><App /><SignInDialog /></StrictMode>);
