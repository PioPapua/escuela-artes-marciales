import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import { installTableSort } from './tableSort.js';

// Soltar un archivo fuera de la zona del comprobante no hace nada (sin esto, la ventana intentaría abrirlo).
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

installTableSort();

createRoot(document.getElementById('root')).render(<App />);
