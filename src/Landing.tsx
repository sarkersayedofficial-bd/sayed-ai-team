import { ArrowRight } from 'lucide-react'
import { APP_VERSION, Logo, ThemeToggle, useTheme } from './theme'

/** Public home page. The workspace itself stays behind the login. */
export function Landing({ onSignIn }: { onSignIn: () => void }) {
  const { theme, toggle } = useTheme()
  return (
    <div className="auth-screen landing">
      <header className="landing-top">
        <Logo height={36}/>
        <div className="landing-top-actions">
          <ThemeToggle theme={theme} toggle={toggle}/>
          <button className="secondary-button" onClick={onSignIn}>Sign in</button>
        </div>
      </header>
      <main className="landing-main">
        <span className="landing-badge"><i/> Coming soon</span>
        <h1>We are building something new.</h1>
        <p>The site is under construction and will launch soon.</p>
        <button className="primary-button landing-cta" onClick={onSignIn}>Owner sign in <ArrowRight size={15}/></button>
      </main>
      <footer className="landing-foot">© {new Date().getFullYear()} Sayvonex · SaaS Workspace · v{APP_VERSION}</footer>
    </div>
  )
}
