// Entry point for the React + Vite bundle (served as /app.js).
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyTheme, readStoredTheme } from './lib/theme';
import './styles/index.css';

applyTheme(readStoredTheme());
const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
