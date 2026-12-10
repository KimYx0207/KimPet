import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { SettingsWindowApp } from './components/SettingsDrawer';
import './styles.css';

const isSettingsView =
  new URLSearchParams(window.location.search).get('view') === 'settings';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isSettingsView ? <SettingsWindowApp /> : <App />}
  </React.StrictMode>
);
