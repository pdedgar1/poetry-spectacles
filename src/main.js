/* =====================================================================
   POEM LENS
   Lenses (one active at a time, like swapping colored glass):
     1. Syllables   — counted by the `syllable` package (retext ecosystem)
     2. Line Length — word count per line
     3. Sentiment   — VADER compound score per line in [-1, 1], plus
                      per-word highlights showing which words trigger it
     4. Meter       — stress patterns from the CMU Pronouncing Dictionary,
                      matched against the classic feet (iamb, trochee,
                      anapest, dactyl); scansion marks appear over words

   Views (how the poem is laid out, independent of the active lens):
     • Lines           — the poem as written
     • Syllable breaks — words split at hyphenation points (Knuth–Liang
                         patterns via `hypher`, the algorithm TeX uses)
     • Word grid       — words become left-aligned cells, columns aligned
                         across lines

   Each lens has one analyze() function that returns { badge, color } per
   line, so adding a new lens means adding one entry to LENSES below.
   ===================================================================== */

import { syllable } from 'syllable';
import vader from 'vader-sentiment';
import Hypher from 'hypher';
import english from 'hyphenation.en-us';
import { dictionary } from 'cmu-pronouncing-dictionary';

const hypher = new Hypher(english);

const SAMPLE_POEM = `Hope is the thing with feathers
That perches in the soul,
And sings the tune without the words,
And never stops at all,

And sweetest in the gale is heard;
And sore must be the storm
That could abash the little bird
That kept so many warm.`;

/* ---------- word helpers ---------- */
function wordsOf(text) {
  return text.trim().split(/\s+/);
}

// split a word at hyphenation points, keeping surrounding punctuation intact
function syllableParts(word) {
  const m = word.match(/^([^A-Za-z]*)([A-Za-z'’-]*)([^A-Za-z]*)$/);
  if (!m || !m[2]) return [word];
  const [, pre, core, post] = m;
  const parts = hypher.hyphenate(core);
  parts[0] = pre + parts[0];
  parts[parts.length - 1] += post;
  return parts;
}

// VADER score for a single word (lexicon lookup, no sentence context)
const wordScoreCache = new Map();
function wordSentiment(word) {
  const clean = word.toLowerCase().replace(/[^a-z'’]/g, '');
  if (!clean) return 0;
  if (!wordScoreCache.has(clean)) {
    wordScoreCache.set(clean, vader.SentimentIntensityAnalyzer.polarity_scores(clean).compound);
  }
  return wordScoreCache.get(clean);
}

/* ---------- meter helpers ---------- */
// monosyllabic function words that verse almost never stresses, even though
// the CMU dictionary (built for speech) often marks them stressed
const UNSTRESSED_WORDS = new Set([
  'the', 'a', 'an', 'of', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'up',
  'with', 'for', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'am',
  'that', 'this', 'it', 'its', 'my', 'his', 'her', 'their', 'our', 'your',
  'so', 'do', 'did', 'does', 'has', 'have', 'had', 'i', 'you', 'he', 'she',
  'we', 'they', 'them', 'me', 'him', 'us', 'by', 'from', 'if', 'than',
  'then', 'when', 'will', 'would', 'could', 'should', 'must', 'may',
  'might', 'shall', 'can', 'there', 'into', 'upon'
]);

// stress pattern for one word: 'u' unstressed, 's' stressed, '?' unknown
const stressCache = new Map();
function stressPattern(word) {
  const clean = word.toLowerCase().replace(/[^a-z']/g, '');
  if (!clean) return '';
  if (stressCache.has(clean)) return stressCache.get(clean);

  let pattern;
  const pron = dictionary[clean];
  if (!pron) {
    pattern = '?'.repeat(Math.max(1, syllable(clean)));
  } else {
    const digits = pron.match(/\d/g) || [];
    if (digits.length === 1) {
      // monosyllables: dictionary stress is unreliable for verse
      pattern = UNSTRESSED_WORDS.has(clean) ? 'u' : (digits[0] === '0' ? 'u' : 's');
    } else {
      pattern = digits.map(d => (d === '0' ? 'u' : 's')).join('');
    }
  }
  stressCache.set(clean, pattern);
  return pattern;
}

const STRESS_GLYPHS = { u: '˘', s: '/', '?': '·' };
function stressGlyphs(word) {
  return [...stressPattern(word)].map(c => STRESS_GLYPHS[c]).join(' ');
}

const FEET = {
  iambic:    'us',
  trochaic:  'su',
  anapestic: 'uus',
  dactylic:  'suu'
};

const METER_COLORS = {
  iambic:    'hsl(210, 70%, 78%)',
  trochaic:  'hsl(5, 70%, 80%)',
  anapestic: 'hsl(45, 85%, 74%)',
  dactylic:  'hsl(130, 50%, 76%)',
  irregular: 'hsl(45, 12%, 88%)'
};

// match a line's stress pattern against each classic foot, best fit wins
function detectMeter(pattern) {
  let best = { name: 'irregular', score: 0, feet: 0 };
  if (!pattern) return best;
  for (const [name, foot] of Object.entries(FEET)) {
    let matches = 0;
    for (let i = 0; i < pattern.length; i++) {
      const want = foot[i % foot.length];
      if (pattern[i] === want || pattern[i] === '?') matches++;
    }
    const score = matches / pattern.length;
    const feet = Math.round(pattern.length / foot.length);
    if (score > best.score) best = { name, score, feet };
  }
  if (best.score < 0.75) return { name: 'irregular', score: best.score, feet: 0 };
  return best;
}

/* ---------- color helpers ---------- */
// map value in [min,max] onto a hue range, growing darker and more
// saturated toward the high end so extremes are easy to tell apart
function scaleColor(value, min, max, hueLow, hueHigh) {
  const t = (max === min) ? 0.5 : (value - min) / (max - min);
  const hue = hueLow + t * (hueHigh - hueLow);
  const sat = 55 + t * 30;    // 55% → 85%
  const light = 90 - t * 24;  // 90% → 66%
  return `hsl(${hue}, ${sat}%, ${light}%)`;
}

// diverging scale for sentiment: intense at both ends, pale near zero
function divergingColor(compound) {
  if (Math.abs(compound) < 0.05) return 'hsl(45, 25%, 88%)';
  const hue = compound < 0 ? 5 : 130;
  const strength = Math.min(1, Math.abs(compound));
  return `hsl(${hue}, ${55 + strength * 30}%, ${88 - strength * 22}%)`;
}

/* ---------- lens definitions ---------- */
const LENSES = {
  syllables: {
    button: 'lens-syllables',
    analyze(lines) {
      const counts = lines.map(l => l.blank ? null : syllable(l.text));
      const vals = counts.filter(c => c !== null);
      const min = Math.min(...vals), max = Math.max(...vals);
      return counts.map(c => c === null ? null : {
        badge: `${c} syl`,
        color: scaleColor(c, min, max, 200, 260)   // light blue → violet
      });
    },
    legend: 'Fewer syllables <span class="swatch" style="background:hsl(200,55%,90%)"></span> → more syllables <span class="swatch" style="background:hsl(260,85%,66%)"></span>'
  },

  length: {
    button: 'lens-length',
    analyze(lines) {
      const counts = lines.map(l => l.blank ? null : wordsOf(l.text).length);
      const vals = counts.filter(c => c !== null);
      const min = Math.min(...vals), max = Math.max(...vals);
      return counts.map(c => c === null ? null : {
        badge: `${c} ${c === 1 ? 'word' : 'words'}`,
        color: scaleColor(c, min, max, 150, 290)   // green → purple
      });
    },
    legend: 'Shorter lines <span class="swatch" style="background:hsl(150,55%,90%)"></span> → longer lines <span class="swatch" style="background:hsl(290,85%,66%)"></span>'
  },

  sentiment: {
    button: 'lens-sentiment',
    analyze(lines) {
      return lines.map(l => {
        if (l.blank) return null;
        // VADER compound score: -1 (most negative) … +1 (most positive)
        const { compound } = vader.SentimentIntensityAnalyzer.polarity_scores(l.text);
        const badge = (compound > 0 ? '+' : '') + compound.toFixed(2);
        return { badge, color: divergingColor(compound) };
      });
    },
    legend: 'Darker mood <span class="swatch" style="background:hsl(5,70%,78%)"></span> · neutral <span class="swatch" style="background:hsl(45,25%,88%)"></span> · brighter mood <span class="swatch" style="background:hsl(130,70%,78%)"></span> — bold words are the ones VADER hears'
  },

  meter: {
    button: 'lens-meter',
    analyze(lines) {
      return lines.map(l => {
        if (l.blank) return null;
        const pattern = wordsOf(l.text).map(stressPattern).join('');
        const { name, score, feet } = detectMeter(pattern);
        const badge = name === 'irregular'
          ? 'irregular'
          : `${name} ×${feet}`;
        return {
          badge: badge + (name !== 'irregular' ? ` · ${Math.round(score * 100)}%` : ''),
          color: METER_COLORS[name]
        };
      });
    },
    legend: 'Iambic <span class="swatch" style="background:hsl(210,70%,78%)"></span> trochaic <span class="swatch" style="background:hsl(5,70%,80%)"></span> anapestic <span class="swatch" style="background:hsl(45,85%,74%)"></span> dactylic <span class="swatch" style="background:hsl(130,50%,76%)"></span> irregular <span class="swatch" style="background:hsl(45,12%,88%)"></span> — ˘ unstressed, / stressed, · unknown word'
  }
};

/* ---------- state ---------- */
const poemInput = document.getElementById('poem-input');
const poemPanel = document.getElementById('poem-panel');
const legendEl  = document.getElementById('legend');
let activeLens = null;    // 'syllables' | 'length' | 'sentiment' | 'meter' | null
let viewMode   = 'flow';  // 'flow' | 'syllable' | 'grid'

function getLines() {
  return poemInput.value.split('\n').map(text => ({
    text,
    blank: text.trim() === ''
  }));
}

/* ---------- word rendering (shared by all views) ---------- */
// build a span for one word; in syllable view the word is split with dots,
// the sentiment lens highlights trigger words, and the meter lens hangs
// scansion marks above each word
function makeWordSpan(word) {
  const span = document.createElement('span');
  span.className = 'word';

  let body = span;
  if (activeLens === 'meter') {
    span.classList.add('with-stress');
    const marks = document.createElement('span');
    marks.className = 'stress';
    marks.textContent = stressGlyphs(word);
    span.appendChild(marks);
    body = document.createElement('span');
    body.className = 'word-body';
    span.appendChild(body);
  }

  if (viewMode === 'syllable') {
    const parts = syllableParts(word);
    parts.forEach((p, i) => {
      if (i > 0) {
        const dot = document.createElement('span');
        dot.className = 'syl-dot';
        dot.textContent = '·';
        body.appendChild(dot);
      }
      body.appendChild(document.createTextNode(p));
    });
  } else {
    body.textContent = word;
  }

  if (activeLens === 'sentiment') {
    const s = wordSentiment(word);
    if (Math.abs(s) >= 0.05) {
      span.classList.add('trigger');
      span.style.background = s > 0 ? 'hsl(130, 75%, 65%)' : 'hsl(5, 85%, 74%)';
      span.title = `${word}: ${(s > 0 ? '+' : '') + s.toFixed(2)}`;
    }
  }
  return span;
}

function makeBadge(name, result) {
  const badge = document.createElement('span');
  badge.className = `line-badge badge-${name}`;
  badge.textContent = result.badge;
  badge.style.background = result.color;
  return badge;
}

/* ---------- flow view (Lines / Syllable breaks) ---------- */
function renderFlow(lines, results) {
  lines.forEach((line, i) => {
    const div = document.createElement('div');
    div.className = 'poem-line' + (line.blank ? ' blank' : '');

    if (!line.blank) {
      const textSpan = document.createElement('span');
      textSpan.className = 'line-text';
      wordsOf(line.text).forEach((w, wi) => {
        if (wi > 0) textSpan.appendChild(document.createTextNode(' '));
        textSpan.appendChild(makeWordSpan(w));
      });
      div.appendChild(textSpan);

      for (const name of Object.keys(LENSES)) {
        div.appendChild(makeBadge(name, results[name][i]));
      }
      if (activeLens) div.style.background = results[activeLens][i].color;
    }
    poemPanel.appendChild(div);
  });
}

/* ---------- grid view (words as left-aligned cells) ---------- */
function renderGrid(lines, results) {
  const grid = document.createElement('div');
  grid.className = 'poem-grid';
  const maxWords = Math.max(...lines.filter(l => !l.blank).map(l => wordsOf(l.text).length));
  grid.style.gridTemplateColumns = `repeat(${maxWords}, max-content) auto`;

  let row = 1;
  lines.forEach((line, i) => {
    if (line.blank) {
      const spacer = document.createElement('div');
      spacer.className = 'grid-spacer';
      spacer.style.gridRow = row++;
      grid.appendChild(spacer);
      return;
    }
    wordsOf(line.text).forEach((w, c) => {
      const cell = makeWordSpan(w);
      cell.classList.add('word-cell');
      cell.style.gridRow = row;
      cell.style.gridColumn = c + 1;
      // lens tint on each cell — unless it's a sentiment trigger word,
      // which keeps its vivid highlight
      if (activeLens && !cell.classList.contains('trigger')) {
        cell.style.background = results[activeLens][i].color;
      }
      grid.appendChild(cell);
    });

    for (const name of Object.keys(LENSES)) {
      const badge = makeBadge(name, results[name][i]);
      badge.style.gridRow = row;
      badge.style.gridColumn = maxWords + 1;
      badge.style.justifySelf = 'end';
      grid.appendChild(badge);
    }
    row++;
  });
  poemPanel.appendChild(grid);
}

/* ---------- render ---------- */
function render() {
  const lines = getLines();
  poemPanel.className = 'poem-panel' + (activeLens ? ` show-${activeLens}` : '');

  if (lines.every(l => l.blank)) {
    poemPanel.innerHTML = '<div class="placeholder">Your poem will appear here.</div>';
    legendEl.innerHTML = '';
    return;
  }

  // run every lens so badges are ready; only the active one is shown/tinted
  const results = {};
  for (const [name, lens] of Object.entries(LENSES)) {
    results[name] = lens.analyze(lines);
  }

  poemPanel.innerHTML = '';
  if (viewMode === 'grid') {
    renderGrid(lines, results);
  } else {
    renderFlow(lines, results);
  }

  legendEl.innerHTML = activeLens ? LENSES[activeLens].legend : '';
}

/* ---------- lens toggle wiring ---------- */
for (const [name, lens] of Object.entries(LENSES)) {
  document.getElementById(lens.button).addEventListener('click', () => {
    activeLens = (activeLens === name) ? null : name;
    for (const [n, l] of Object.entries(LENSES)) {
      document.getElementById(l.button).setAttribute('aria-pressed', String(activeLens === n));
    }
    render();
  });
}

/* ---------- view switcher wiring ---------- */
const VIEWS = { flow: 'view-flow', syllable: 'view-syllable', grid: 'view-grid' };
for (const [name, id] of Object.entries(VIEWS)) {
  document.getElementById(id).addEventListener('click', () => {
    viewMode = name;
    for (const [n, vid] of Object.entries(VIEWS)) {
      document.getElementById(vid).setAttribute('aria-pressed', String(viewMode === n));
    }
    render();
  });
}

/* ---------- file upload ---------- */
document.getElementById('file-input').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => { poemInput.value = reader.result; render(); };
  reader.readAsText(file);
});

/* ---------- live typing ---------- */
poemInput.addEventListener('input', render);

/* ---------- start with a sample so the page isn't empty ---------- */
poemInput.value = SAMPLE_POEM;
render();
