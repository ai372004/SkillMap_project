// Reads the content JSON files in this folder. They are the editable source of
// the content: the seed step copies them into the database (src/db/seed.js),
// and the server then reads the content from the database.
import { readFileSync } from 'node:fs';

const load = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));

/** @returns {{ tracks: object[], quiz: object, byTrack: Record<string, object> }} */
export function readContentFiles() {
  const tracks = load('./tracks.json');
  const quiz = load('./track-quiz.json');
  const byTrack = Object.fromEntries(tracks.map((t) => [t.id, load(`./${t.id}.json`)]));
  return { tracks, quiz, byTrack };
}
