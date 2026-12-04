import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { Toaster } from 'sonner'
import App from './App'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
      <Toaster position="top-center" richColors closeButton toastOptions={{ style: { fontFamily: 'IBM Plex Sans Thai, sans-serif' } }} />
    </BrowserRouter>
  </React.StrictMode>,
)
