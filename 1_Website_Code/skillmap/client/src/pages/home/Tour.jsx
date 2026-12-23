import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useLang } from '../../i18n/LanguageContext.jsx';
import { textDir } from '../../i18n/textDir.js';
import { LevelBadge, Meter, trackById } from '../../components/Bits.jsx';
import CertificatePaper from '../../components/CertificatePaper.jsx';
import CodeLines from '../../components/CodeLines.jsx';
import CodeReview from '../../components/CodeReview.jsx';
import Markdown from '../../components/Markdown.jsx';
import PlanStep from '../../components/PlanStep.jsx';
import ProgressChart from '../../components/ProgressChart.jsx';
import * as example from './example.js';

// The student's journey as five stations on one line. Beside each station is
// the part of the site it leads to: the same components, with example data.

function Match({ tracks }) {
  const { t, pick } = useLang();
  return (
    <ul className="match-list match-list--compact">
      {example.MATCH.map(({ track: id, percent }) => {
        const track = trackById(tracks, id);
        if (!track) return null;
        return (
          <li key={id} style={{ '--track-base': track.color }}>
            <div className="match-list__top">
              <span className="match-list__name">{pick(track.name)}</span>
              <span className="match-list__pct">{t('common.percent', { n: percent })}</span>
            </div>
            <Meter value={percent} color={track.color} label={`${pick(track.name)} ${percent}%`} />
          </li>
        );
      })}
    </ul>
  );
}

function Level({ track }) {
  const { t, pick } = useLang();
  return (
    <>
      <p className="tour__label">{t('home.attemptsTitle')}</p>
      <ProgressChart attempts={example.ATTEMPTS} track={track} />
      <p className="tour__label">{t('home.weakTitle')}</p>
      <ul className="weak-topics">
        {example.WEAK_TOPICS.map((topic) => (
          <li key={topic.title.en}>
            <span className="weak-topics__title">{pick(topic.title)}</span>
            <LevelBadge level="beginner" />
            <span className="step-note step-note--weak">
              {t('plan.testWrong', { n: topic.wrong, total: topic.total })}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

// The visitor can answer the question of this step, as a student does.
function Step() {
  const [done, setDone] = useState(false);
  const { check } = example.STEP;
  const save = async (next, answer) => {
    const correct = answer === example.ANSWER;
    if (!next || correct) setDone(next);
    return { correct, explain: example.EXPLAIN, check: { ...check, options: [...check.options].reverse() } };
  };
  return (
    <ol className="line-steps">
      <PlanStep step={example.STEP} marker={1} done={done} current onSave={save} />
    </ol>
  );
}

function Code() {
  const { t, lang } = useLang();
  const { file, line, code, result, question, answer, comment } = example.QUESTION;
  return (
    <>
      <CodeReview review={example.REVIEW[lang]} />
      <p className="tour__label">{t('home.questionTitle')}</p>
      <div className={`explain-item explain-item--${result}`}>
        <div className="code-view">
          <p className="code-view__name" dir="ltr">
            {file}
          </p>
          <CodeLines code={code} first={line} />
        </div>
        <Markdown text={question[lang]} className="explain-item__question" />
        <p className="explain-item__label">{t('home.studentAnswer')}</p>
        <blockquote className="explain-item__answer" dir={textDir(answer[lang])}>
          {answer[lang]}
        </blockquote>
        <p className="tour__mark">
          <span className="explain-item__result">{t(`explain.result.${result}`)}</span>
          {comment[lang]}
        </p>
      </div>
    </>
  );
}

function Paper({ track }) {
  const { t, pick } = useLang();
  return (
    <>
      <CertificatePaper certificate={{ ...example.CERTIFICATE, track }} name={pick(example.NAME)} />
      <Link to={`/verify/${example.CERTIFICATE.code}`} className="btn btn--ghost">
        {t('home.openVerify')}
      </Link>
    </>
  );
}

export default function Tour({ tracks }) {
  const { t } = useLang();
  const track = trackById(tracks, example.TRACK);
  const stops = [
    { id: 'track', part: <Match tracks={tracks} /> },
    { id: 'level', part: <Level track={track} /> },
    { id: 'plan', part: <Step /> },
    { id: 'tasks', part: <Code /> },
    { id: 'certificate', part: <Paper track={track} /> },
  ];
  return (
    <section className="section" aria-labelledby="tour-title">
      <h2 id="tour-title" className="section__title">
        {t('home.tourTitle')}
      </h2>
      <p className="section__lead">{t('home.tourLead')}</p>
      <ol className="tour">
        {stops.map(({ id, part }, i) => (
          <li key={id} className={`tour__stop tour__stop--${id}`}>
            <div className="tour__text">
              <span className="tour__num" aria-hidden="true">
                {i + 1}
              </span>
              <h3>{t(`home.stops.${id}.title`)}</h3>
              <p>{t(`home.stops.${id}.text`)}</p>
            </div>
            <div className="tour__part">{part}</div>
          </li>
        ))}
      </ol>
    </section>
  );
}
