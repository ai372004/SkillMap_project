import { startTransition, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useLang } from '../i18n/LanguageContext.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { Logo } from './Bits.jsx';
import ErrorBoundary from './ErrorBoundary.jsx';
import OfflineBanner from './OfflineBanner.jsx';
import BadgeToast from './BadgeToast.jsx';
import Assistant from './Assistant.jsx';
import Bell from './Bell.jsx';
import { useRouteEffects } from '../useRouteEffects.js';
import { refreshNotifications, resetNotifications, useUnseenReplies } from '../notifications.js';
import { useOpenOverPage } from '../hooks.js';
import { useTheme } from '../theme/ThemeContext.jsx';

// Browsers that can install the site as an app announce it with this event;
// we keep it and offer a button in the footer.
function useInstallPrompt() {
  const [prompt, setPrompt] = useState(null);
  useEffect(() => {
    const keep = (e) => {
      e.preventDefault();
      setPrompt(e);
    };
    const done = () => setPrompt(null);
    window.addEventListener('beforeinstallprompt', keep);
    window.addEventListener('appinstalled', done);
    return () => {
      window.removeEventListener('beforeinstallprompt', keep);
      window.removeEventListener('appinstalled', done);
    };
  }, []);
  const install = async () => {
    prompt?.prompt();
    await prompt?.userChoice;
    setPrompt(null);
  };
  return [prompt, install];
}

export default function Layout() {
  const { t, tn, toggle, lang } = useLang();
  const [installPrompt, install] = useInstallPrompt();
  const { user, ready, logout } = useAuth();
  const { theme, toggleTheme, allowDark } = useTheme();
  const themeLabel = theme === 'dark' ? t('nav.toLight') : t('nav.toDark');
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useOpenOverPage(); // the menu on phones
  useRouteEffects();
  const unseen = useUnseenReplies();
  const isStudent = user && user.role !== 'admin';
  // During a test there is no assistant to ask for the answers, and nothing pops up over the questions.
  const inTest = /^\/(level-test|track-quiz)(\/|$)/.test(location.pathname);

  // Check for new supervisor replies and badges on every page change and when the tab regains focus.
  const studentId = isStudent ? user.id : null;
  useEffect(() => {
    if (!studentId) return resetNotifications();
    refreshNotifications(studentId);
    const onFocus = () => document.visibilityState === 'visible' && refreshNotifications(studentId);
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
  }, [studentId, location.pathname]);

  // The page changes and the account closes in one step, so a page for members
  // does not ask to log in again on the way out.
  const handleLogout = () => {
    navigate('/');
    startTransition(logout);
  };

  // Moves there without a new address: the offline demo keeps its page after the #.
  const skipToContent = (e) => {
    e.preventDefault();
    document.getElementById('main').focus();
  };

  return (
    <div className="shell">
      <a className="skip-link" href="#main" onClick={skipToContent}>
        {lang === 'ar' ? 'انتقل إلى المحتوى' : 'Skip to content'}
      </a>
      <header className="topbar">
        <div className="topbar__inner">
          <Link
            to={!user ? '/' : user.role === 'admin' ? '/admin' : '/dashboard'}
            className="topbar__brand"
            aria-label={t('brand')}
          >
            <Logo />
          </Link>

          {user && !user.mustChangePassword && <Bell key={user.id} />}

          <button
            type="button"
            className="topbar__menu"
            aria-expanded={open}
            aria-controls="main-nav"
            onClick={() => setOpen(!open)}
          >
            <span className="sr-only">{t('nav.menu')}</span>
            <span className="burger" aria-hidden="true" />
          </button>

          <nav id="main-nav" className={`topbar__nav${open ? ' is-open' : ''}`}>
            {user?.role === 'admin' && <NavLink to="/admin">{t('nav.admin')}</NavLink>}
            {user && user.role !== 'admin' && (
              <>
                <NavLink to="/dashboard">{t('nav.dashboard')}</NavLink>
                <NavLink to="/plan">{t('nav.plan')}</NavLink>
                <NavLink to="/tasks">
                  {t('nav.tasks')}
                  {unseen > 0 && (
                    <span className="nav-badge">
                      <span aria-hidden="true">{unseen}</span>
                      <span className="sr-only">{tn('nav.newReplies', unseen)}</span>
                    </span>
                  )}
                </NavLink>
              </>
            )}
            <NavLink to="/community">{t('nav.community')}</NavLink>
            {/* Until a saved session is checked we don't know which links to show,
                so neither set appears; this avoids a flash of "Log in" on refresh. */}
            {ready && !user && (
              <>
                <NavLink to="/login">{t('nav.login')}</NavLink>
                <NavLink to="/register" className="nav-cta">
                  {t('nav.register')}
                </NavLink>
              </>
            )}
            {/* Hidden while dark mode is switched off (DARK_MODE_ENABLED in ThemeContext.jsx). */}
            {allowDark && (
              <button
                type="button"
                className="theme-toggle"
                onClick={toggleTheme}
                aria-label={themeLabel}
                title={themeLabel}
              >
                {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
              </button>
            )}
            <button type="button" className="lang-toggle" onClick={toggle} lang={lang === 'ar' ? 'en' : 'ar'}>
              {t('nav.switchLang')}
            </button>
            {user && <NavLink to="/account">{t('nav.account')}</NavLink>}
            {user && (
              <button type="button" className="link-button" onClick={handleLogout}>
                {t('nav.logout')}
              </button>
            )}
          </nav>
        </div>
      </header>

      <OfflineBanner />

      <main id="main" className="main" tabIndex={-1}>
        <ErrorBoundary resetKey={location.pathname} lang={lang}>
          <Outlet />
        </ErrorBoundary>
      </main>

      <footer className="footer">
        <p>{t('common.footer')}</p>
        <Link to="/verify" className="text-link">
          {t('verify.link')}
        </Link>
        {installPrompt && (
          <button type="button" className="btn btn--ghost btn--small footer__install" onClick={install}>
            {t('common.install')}
          </button>
        )}
      </footer>

      {isStudent && !inTest && <BadgeToast />}
      {user && !user.mustChangePassword && !inTest && <Assistant key={user.id} />}
    </div>
  );
}

function MoonIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path
        d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SunIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="4.5" fill="none" stroke="currentColor" strokeWidth="2" />
      <path
        d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
