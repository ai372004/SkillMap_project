import { Suspense } from 'react';
import { Link } from 'react-router-dom';
import { useLang } from '../i18n/LanguageContext.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { useTracks } from '../hooks.js';
import RouteMap from '../components/RouteMap.jsx';
import { Loading } from '../components/States.jsx';
import { lazyPart } from '../lazyPart.js';

const More = lazyPart(() => import('./home/More.jsx'));

export default function Home() {
  const { t } = useLang();
  const { user, ready, error } = useAuth();
  const { data: tracks } = useTracks();

  return (
    <>
      <section className="hero">
        <div className="hero__text">
          <h1 className="hero__title">{t('home.title')}</h1>
          <p className="hero__lead">{t('home.lead')}</p>
          <div className="hero__actions">
            {!ready && !error ? null : user || error ? (
              <Link to="/dashboard" className="btn btn--primary btn--lg">
                {t('home.continue')}
              </Link>
            ) : (
              <>
                <Link to="/register" className="btn btn--primary btn--lg">
                  {t('home.start')}
                </Link>
                <Link to="/login" className="btn btn--ghost btn--lg">
                  {t('home.haveAccount')}
                </Link>
              </>
            )}
          </div>
        </div>
        <RouteMap tracks={tracks} />
      </section>
      {tracks && (
        <Suspense fallback={<Loading />}>
          <More tracks={tracks} />
        </Suspense>
      )}
    </>
  );
}
