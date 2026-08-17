import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { usePipeline } from './store';
import './index.css';

// 暴露 store 供冒煙測試/除錯(開專案、驗證狀態)
(window as unknown as { __pipeline: typeof usePipeline }).__pipeline = usePipeline;

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
