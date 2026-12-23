/** OPF 里的书目信息；缺的字段是空串。 */
export interface PluginEpubMetadataFields {
  isbn: string;
  language: string;
  publisher: string;
}

/** 从 EPUB 的 OPF 文本里取 ISBN、语言、出版社，供插件认书用；只读本地文件，不联网补全。 */
export class PluginEpubMetadata {
  private static readonly MAX_VALUE_CHARS: number = 200;

  static parse(opf: string): PluginEpubMetadataFields {
    return {
      isbn: PluginEpubMetadata.isbn(opf || ''),
      language: PluginEpubMetadata.values(opf || '', 'language')[0] || '',
      publisher: PluginEpubMetadata.values(opf || '', 'publisher')[0] || ''
    };
  }

  private static values(opf: string, tag: string): string[] {
    const out: string[] = [];
    const re = new RegExp(`<(?:dc:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:dc:)?${tag}>`, 'gi');
    let match: RegExpExecArray | null = re.exec(opf);
    while (match) {
      const value = PluginEpubMetadata.decode(match[1]);
      if (value) out.push(value);
      match = re.exec(opf);
    }
    return out;
  }

  /** 一本书常有好几个 identifier（UUID、Calibre 编号、ISBN）：校验位对得上的才算 ISBN。 */
  private static isbn(opf: string): string {
    for (const value of PluginEpubMetadata.values(opf, 'identifier')) {
      const compact = value.replace(/^urn:/i, '').replace(/^isbn[:：\s]*/i, '').replace(/[-\s]/g, '').toUpperCase();
      if (PluginEpubMetadata.isIsbn(compact)) return compact;
    }
    return '';
  }

  private static isIsbn(text: string): boolean {
    if (/^97[89]\d{10}$/.test(text)) {
      let sum = 0;
      for (let i = 0; i < 13; i++) sum += Number(text[i]) * (i % 2 === 0 ? 1 : 3);
      return sum % 10 === 0;
    }
    if (/^\d{9}[\dX]$/.test(text)) {
      let sum = 0;
      for (let i = 0; i < 10; i++) sum += (text[i] === 'X' ? 10 : Number(text[i])) * (10 - i);
      return sum % 11 === 0;
    }
    return false;
  }

  private static decode(raw: string): string {
    return raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, '\'')
      .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().slice(0, PluginEpubMetadata.MAX_VALUE_CHARS);
  }
}
