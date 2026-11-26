import { lookupEntry, normalizeWord, BUILTIN_LEXICON } from './lexicon.js';

const VOCAB_KEY = 'vocab_items_v1';

function loadVocab() {
  const list = qingye.kv.get(VOCAB_KEY, []);
  return Array.isArray(list) ? list : [];
}

function saveVocab(list) {
  qingye.kv.set(VOCAB_KEY, list.slice(0, 500));
}

export function lookupSelection(ctx) {
  const entry = lookupEntry(ctx.selectedText || '');
  const autoSave = Boolean(qingye.config.get('autoSaveLookup'));
  let list = loadVocab();
  if (autoSave && entry.headword && entry.headword !== '(空选区)') {
    const exists = list.some((item) => item.word === entry.headword);
    if (!exists) {
      list.unshift({
        word: entry.headword,
        zh: entry.zh,
        bookName: ctx.bookName || '',
        chapterTitle: ctx.chapterTitle || '',
        addedAt: Date.now()
      });
      saveVocab(list);
    }
  }
  return {
    mode: 'lookup',
    entry,
    context: {
      bookName: ctx.bookName || '',
      chapterIndex: ctx.chapterIndex ?? 0,
      chapterTitle: ctx.chapterTitle || ''
    },
    vocab: list
  };
}

export function openVocabPanel(ctx) {
  return {
    mode: 'vocab',
    entry: null,
    context: {
      bookName: (ctx && ctx.bookName) || '',
      chapterIndex: (ctx && ctx.chapterIndex) ?? 0,
      chapterTitle: (ctx && ctx.chapterTitle) || ''
    },
    vocab: loadVocab()
  };
}

export function saveWord(payload) {
  const word = normalizeWord(payload && payload.word);
  if (!word) return { ok: false, vocab: loadVocab() };
  const zh = String((payload && payload.zh) || lookupEntry(word).zh);
  const list = loadVocab().filter((item) => item.word !== word);
  list.unshift({
    word,
    zh,
    bookName: String((payload && payload.bookName) || ''),
    chapterTitle: String((payload && payload.chapterTitle) || ''),
    addedAt: Date.now()
  });
  saveVocab(list);
  return { ok: true, vocab: list };
}

export function removeWord(payload) {
  const word = normalizeWord(payload && payload.word);
  const list = loadVocab().filter((item) => item.word !== word);
  saveVocab(list);
  return { ok: true, vocab: list };
}

export function saveAsAnnotation(payload) {
  const prefix = String(qingye.config.get('notePrefix') || '[生词]');
  const word = normalizeWord(payload && payload.word);
  const zh = String((payload && payload.zh) || '');
  if (!word) return { ok: false };
  const ok = qingye.reader.addAnnotation({
    bookText: word,
    content: `${prefix} ${zh}`.trim()
  });
  return { ok };
}

export function translateLines(req) {
  const lines = Array.isArray(req && req.lines) ? req.lines : [];
  const translated = lines.map((line) => {
    const raw = String(line || '');
    return raw.replace(/\b[A-Za-z]{3,}\b/g, (token) => {
      const hit = BUILTIN_LEXICON[token.toLowerCase()];
      return hit ? `${token}（${hit.zh.split('；')[0]}）` : token;
    });
  });
  return { lines: translated };
}
