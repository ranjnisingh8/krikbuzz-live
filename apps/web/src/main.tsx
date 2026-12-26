import '@fontsource-variable/archivo/standard.css';
import '@fontsource/hind/400.css';
import '@fontsource/hind/600.css';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { live } from './match.ts';
import { resume } from './session.ts';

live.start();
void resume();
const back = () => {
  live.wake();
  void resume();
};
addEventListener('online', back);
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && live.wake());

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
