// The part of the conversation sent with each question to the assistant: the
// newest turns, with long ones cut, so the request stays small however long
// the chat gets. (The server applies the same limits again.)
const MAX_TURNS = 20;
const MAX_CHARS = 6000;
const MAX_LAST_ANSWER = 16_000;
const MAX_TOTAL = 30_000;

// Keeps a little of the start and all it can of the end, which is where an
// answer that stopped goes on from.
function cut(text, max) {
  if (text.length <= max) return text;
  const start = Math.floor(max / 4);
  return `${text.slice(0, start)}\n[…]\n${text.slice(start - max)}`;
}

export function forRequest(history) {
  const turns = history.slice(-MAX_TURNS);
  const lastAnswer = turns.map((m) => m.role).lastIndexOf('assistant');
  const recent = turns.map(({ role, content }, i) => ({
    role,
    content: cut(content, i === lastAnswer ? MAX_LAST_ANSWER : MAX_CHARS),
  }));
  let total = recent.reduce((sum, m) => sum + m.content.length, 0);
  while (recent.length > 1 && (total > MAX_TOTAL || recent[0].role !== 'user')) total -= recent.shift().content.length;
  return recent;
}
