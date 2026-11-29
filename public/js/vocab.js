// Learn mode: grade what the player said (Gradium transcript or typed) against German words.
// A word is "die Tasse": article + noun. The noun must be right (small spelling slips from the
// transcript are forgiven); the article decides between a perfect answer and a near miss.

const ARTICLES = ['der', 'die', 'das'];

// the colour code German teachers use for the three genders
export const ARTICLE_COLOR = { der: '#5aa9ff', die: '#ff6b6b', das: '#5fd08a' };

export function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitWord(de) {
  const [article, ...rest] = String(de).split(' ');
  return { article: article.toLowerCase(), noun: rest.join(' ') };
}

function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/**
 * Grade one utterance against one word.
 * -> { status: 'perfect' | 'article' | 'noArticle' | null, said: article the player used, dist }
 *    'article': right noun, wrong article. 'noArticle': right noun, no article.
 */
export function grade(heard, word) {
  const toks = norm(heard).split(' ').filter(Boolean);
  const { article, noun } = splitWord(word.de);
  const target = norm(noun).replace(/ /g, '');
  // umlauts typed without their dots ("Loffel", "Brotchen") count as spelled right
  const plain = norm(noun.replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u')).replace(/ /g, '');
  if (!toks.length || !target) return { status: null };
  // Short nouns must be exact: German is full of near pairs (Tasse/Kasse/Tasche, Bus/Buch).
  // Long ones forgive one slip, very long ones two.
  const allowed = target.length >= 12 ? 2 : target.length >= 8 ? 1 : 0;
  let best = null;
  for (let i = 0; i < toks.length; i++) {
    // the transcript sometimes splits compounds ("Regen Schirm"): also try joining with the next token
    for (const [tok, span] of [[toks[i], 1], [toks[i] + (toks[i + 1] || ''), 2]]) {
      if (span === 2 && !toks[i + 1]) continue;
      const d = tok === plain ? 0 : lev(tok, target);
      if (d <= allowed && (!best || d < best.dist)) best = { at: i, dist: d };
    }
  }
  if (!best) return { status: null };
  const said = ARTICLES.includes(toks[best.at - 1]) ? toks[best.at - 1] : '';
  const status = !said ? 'noArticle' : said === article ? 'perfect' : 'article';
  return { status, said, dist: best.dist };
}

const RANK = { perfect: 3, article: 2, noArticle: 2 };
export function rank(g) {
  return RANK[g?.status] || 0;
}
