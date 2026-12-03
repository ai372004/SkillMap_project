import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import { LevelChart, TrackChart } from '../components/Charts.jsx';

const tracks = [
  { id: 'uiux', color: '#8A4B8F', name: { ar: 'تصميم', en: 'UI/UX' } },
  { id: 'data', color: '#94660F', name: { ar: 'بيانات', en: 'Data' } },
];
const inEnglish = (ui) => render(<LanguageProvider>{ui}</LanguageProvider>);

describe('Admin charts', () => {
  beforeEach(() => localStorage.setItem('masar.lang', 'en'));
  afterEach(cleanup);

  it('labels every track bar with its name and both numbers', () => {
    inEnglish(<TrackChart tracks={tracks} chosen={{ uiux: 3, data: 1 }} recommended={{ uiux: 2, data: 4 }} />);
    expect(screen.getByText('UI/UX')).toBeInTheDocument();
    expect(screen.getByLabelText('UI/UX: chosen by 3')).toBeInTheDocument();
    expect(screen.getByLabelText('Data: suggested to 4')).toBeInTheDocument();
    // The longest bar fills the scale; the others are in proportion to it.
    expect(screen.getByLabelText('Data: suggested to 4').style.inlineSize).toBe('100%');
    expect(screen.getByLabelText('UI/UX: chosen by 3').style.inlineSize).toBe('75%');
  });

  it('splits each track by level, skips empty levels and shows the figures on focus', () => {
    inEnglish(
      <LevelChart
        tracks={tracks}
        levelsByTrack={{
          uiux: { beginner: 2, intermediate: 0, advanced: 1 },
          data: { beginner: 0, intermediate: 0, advanced: 0 },
        }}
      />
    );
    const seg = screen.getByLabelText('UI/UX, Beginner: 2');
    expect(seg).toHaveTextContent('2');
    expect(screen.queryByLabelText('UI/UX, Intermediate: 0')).toBeNull();
    fireEvent.focus(seg);
    expect(screen.getByRole('status')).toHaveTextContent('UI/UX, Beginner: 2');
  });
});
