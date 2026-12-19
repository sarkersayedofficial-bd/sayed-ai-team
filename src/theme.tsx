import { useEffect, useState } from 'react'
import { Moon, Sun } from 'lucide-react'

export const APP_VERSION = '3.1.0'
export const APP_NAME = 'Sayvonex'
const KEY = 'sayvonex-theme'
type Theme = 'dark' | 'light'

export function readTheme(): Theme {
  try { return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark' } catch { return 'dark' }
}
export function applyTheme(t: Theme) {
  document.documentElement.setAttribute('data-theme', t)
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'light' ? '#f3f5fa' : '#0d1018')
}
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(readTheme)
  useEffect(() => {
    applyTheme(theme)
    try { localStorage.setItem(KEY, theme) } catch { /* private mode: the choice just lasts for this visit */ }
    window.dispatchEvent(new Event('sv-theme'))
  }, [theme])
  useEffect(() => { // several screens (login, app) each own a copy of this state; keep them in step
    const sync = () => setTheme(readTheme())
    window.addEventListener('sv-theme', sync)
    return () => window.removeEventListener('sv-theme', sync)
  }, [])
  return { theme, toggle: () => setTheme(t => t === 'dark' ? 'light' : 'dark') }
}

/** The Sayvonex logo. Both versions are in the page; CSS shows the one that matches the theme, so there is no flash. */
export function Logo({ className = '', height = 40 }: { className?: string; height?: number }) {
  return <span className={`sv-logo ${className}`} style={{ height }} role="img" aria-label={`${APP_NAME} — SaaS Workspace`}>
    <img className="sv-logo-dark" src="/brand/logo-dark.png" alt="" height={height}/>
    <img className="sv-logo-light" src="/brand/logo-light.png" alt="" height={height}/>
  </span>
}

export function ThemeToggle({ theme, toggle }: { theme: Theme; toggle: () => void }) {
  return <button className="icon-button theme-toggle" onClick={toggle} title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} aria-label="Toggle theme">
    {theme === 'dark' ? <Sun size={18}/> : <Moon size={18}/>}
  </button>
}
