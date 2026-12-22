// The direction a text people wrote reads in. Arabic here often starts with an
// English term ("Flexbox يرتّب العناصر"), which dir="auto" would lay out from the
// left, and it lays out an empty box from the left too. This looks at the words
// instead; with none to judge by it gives undefined and the text follows the page.
const ARABIC_WORD = /[\u0620-\u064a\u066e-\u06d3][\u0600-\u06ff]*/g;
const LATIN_WORD = /[a-z]+/gi;
const CODE_AND_LINKS = /```[\s\S]*?(?:```|$)|`[^`\n]*`|https?:\/\/\S+/g;

export function textDir(text) {
  const words = String(text ?? '').replace(CODE_AND_LINKS, ' ');
  const arabic = words.match(ARABIC_WORD)?.length ?? 0;
  const latin = words.match(LATIN_WORD)?.length ?? 0;
  if (!arabic && !latin) return undefined;
  const startsArabic = arabic > 0 && (!latin || words.search(ARABIC_WORD) < words.search(LATIN_WORD));
  return startsArabic || arabic / (arabic + latin) > 0.25 ? 'rtl' : 'ltr';
}
