export const BUILTIN_LEXICON = {
  serendipity: {
    phonetic: "/ˌser.ənˈdɪp.ə.ti/",
    pos: "n.",
    zh: "意外发现珍奇事物的机缘；不期而遇的美好",
    example: "Reading a great book by chance is pure serendipity."
  },
  ephemeral: {
    phonetic: "/ɪˈfem.ər.əl/",
    pos: "adj.",
    zh: "朝生暮死的；转瞬即逝的；短暂的",
    example: "Fame in the digital age is often ephemeral."
  },
  lucid: {
    phonetic: "/ˈluː.sɪd/",
    pos: "adj.",
    zh: "清晰易懂的；神志清醒的；透亮的",
    example: "She gave a lucid account of the complex theory."
  },
  resilience: {
    phonetic: "/rɪˈzɪl.jəns/",
    pos: "n.",
    zh: "韧性；恢复力；适应逆境的能力",
    example: "Characters with quiet resilience stay in memory."
  },
  solitude: {
    phonetic: "/ˈsɒl.ɪ.tjuːd/",
    pos: "n.",
    zh: "独处；幽静；僻静处",
    example: "Deep reading thrives in peaceful solitude."
  },
  chapter: {
    phonetic: "/ˈtʃæp.tər/",
    pos: "n.",
    zh: "章节；人生或历史的篇章",
    example: "Every chapter opens a new horizon."
  }
};

export function normalizeWord(raw) {
  return String(raw || '')
    .trim()
    .replace(/^[^A-Za-z0-9\u4e00-\u9fa5]+|[^A-Za-z0-9\u4e00-\u9fa5]+$/g, '');
}

export function lookupEntry(word) {
  const clean = normalizeWord(word);
  const lower = clean.toLowerCase();
  if (BUILTIN_LEXICON[lower]) {
    return Object.assign({ headword: lower, found: true }, BUILTIN_LEXICON[lower]);
  }
  const stem = lower.replace(/(?:ing|ed|es|s)$/, '');
  if (stem && BUILTIN_LEXICON[stem]) {
    return Object.assign({ headword: stem, found: true }, BUILTIN_LEXICON[stem]);
  }
  return {
    headword: clean || '(空选区)',
    phonetic: '',
    pos: 'phrase',
    zh: clean ? `词条「${clean}」（长度 ${clean.length} 字符，可加入生词本并添加自定义释义）` : '请先在正文中选中词句',
    example: '',
    found: false
  };
}
