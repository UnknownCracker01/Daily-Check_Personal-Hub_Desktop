import React from 'react';
import ReactDOM from 'react-dom/client';
import '../UI_Design/WebsiteBase/tokens.css';
import '../UI_Design/WebsiteBase/themes.css';
import '../UI_Design/WebsiteBase/layout.css';
import '../UI_Design/WebsiteBase/components.css';
import { App } from './App';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
