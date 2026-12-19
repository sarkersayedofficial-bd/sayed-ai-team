
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './style.css'
import './theme-v3.css'
import './theme-light.generated.css'
import './brand.css'
import { applyTheme, readTheme } from './theme'

applyTheme(readTheme())

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
