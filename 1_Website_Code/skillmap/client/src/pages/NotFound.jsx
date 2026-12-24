import { Link } from 'react-router-dom';
import { useLang } from '../i18n/LanguageContext.jsx';
import EmptyState from '../components/EmptyState.jsx';

/** A page that is not there; `title`, `to` and `back` say it for a post or a track. */
export default function NotFound({ title, to = '/', back }) {
  const { t } = useLang();
  return (
    <div className="page page--narrow not-found">
      <EmptyState
        art="lost"
        title={title ?? t('notFound.title')}
        text={title ? '' : t('notFound.text')}
        headingLevel={1}
      >
        <Link to={to} className="btn btn--primary">
          {back ?? t('notFound.back')}
        </Link>
      </EmptyState>
    </div>
  );
}
