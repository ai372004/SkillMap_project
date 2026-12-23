import { Link } from 'react-router-dom';
import { useLang } from '../../i18n/LanguageContext.jsx';
import { textDir } from '../../i18n/textDir.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import Markdown from '../../components/Markdown.jsx';
import { CHAT } from './example.js';
import Projects from './Projects.jsx';
import Tour from './Tour.jsx';

// The home page below its first screen. It loads right after it, so the first
// visit does not wait for the components of the examples.

function Assistant() {
  const { t, lang } = useLang();
  const { question, answer } = CHAT[lang];
  return (
    <section className="section ask" aria-labelledby="ask-title">
      <div>
        <h2 id="ask-title" className="section__title">
          {t('home.assistantTitle')}
        </h2>
        <p className="section__lead">{t('home.assistantText')}</p>
      </div>
      <div className="ask__chat">
        <div className="bubble bubble--user" dir={textDir(question)}>
          <p>{question}</p>
        </div>
        <div className="bubble bubble--assistant">
          <Markdown text={answer} />
        </div>
      </div>
    </section>
  );
}

function Tracks({ tracks }) {
  const { t, pick } = useLang();
  return (
    <section className="section" aria-labelledby="tracks-title">
      <h2 id="tracks-title" className="section__title">
        {t('home.tracksTitle')}
      </h2>
      <p className="section__lead">{t('home.tracksLead')}</p>
      <ul className="track-list">
        {tracks.map((track) => (
          <li key={track.id} className="track-list__item" style={{ '--track-base': track.color }}>
            <h3>{pick(track.name)}</h3>
            <p>{pick(track.description)}</p>
            <p className="tools">{track.tools.join(', ')}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function More({ tracks }) {
  const { t } = useLang();
  const { user } = useAuth();
  return (
    <>
      <Tour tracks={tracks} />
      <Assistant />
      <Projects />
      <Tracks tracks={tracks} />
      {!user && (
        <section className="home-end" aria-labelledby="end-title">
          <h2 id="end-title">{t('home.endTitle')}</h2>
          <p>{t('home.endText')}</p>
          <Link to="/register" className="btn btn--primary btn--lg">
            {t('home.start')}
          </Link>
        </section>
      )}
    </>
  );
}
