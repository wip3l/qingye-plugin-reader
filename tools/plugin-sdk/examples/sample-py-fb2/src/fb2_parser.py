import qingye


def _strip_tags(fragment):
    out = []
    in_tag = False
    for ch in fragment:
        if ch == '<':
            in_tag = True
        elif ch == '>':
            in_tag = False
        elif not in_tag:
            out.append(ch)
    text = ''.join(out)
    text = text.replace('&lt;', '<').replace('&gt;', '>').replace('&quot;', '"').replace('&apos;', "'").replace('&amp;', '&')
    return text.strip()


def _extract_first_tag(xml_text, tag_name):
    open_pat = '<' + tag_name
    idx = xml_text.find(open_pat)
    if idx < 0:
        return ''
    gt = xml_text.find('>', idx)
    if gt < 0:
        return ''
    close_tag = '</' + tag_name + '>'
    end = xml_text.find(close_tag, gt + 1)
    if end < 0:
        return ''
    return xml_text[gt + 1:end]


def _extract_all_tags(xml_text, tag_name):
    items = []
    open_pat = '<' + tag_name
    close_tag = '</' + tag_name + '>'
    pos = 0
    n = len(xml_text)
    while pos < n:
        idx = xml_text.find(open_pat, pos)
        if idx < 0:
            break
        after = idx + len(open_pat)
        if after < n and xml_text[after] not in ('>', ' ', '\t', '\r', '\n', '/'):
            pos = after
            continue
        gt = xml_text.find('>', after)
        if gt < 0:
            break
        if xml_text[gt - 1] == '/':
            pos = gt + 1
            continue
        end = xml_text.find(close_tag, gt + 1)
        if end < 0:
            break
        items.append(xml_text[gt + 1:end])
        pos = end + len(close_tag)
    return items


def parse_fb2_xml(xml_text, fallback_name='未命名 FB2'):
    desc = _extract_first_tag(xml_text, 'description')
    title = _strip_tags(_extract_first_tag(desc, 'book-title')) or fallback_name

    author_block = _extract_first_tag(desc, 'author')
    first_name = _strip_tags(_extract_first_tag(author_block, 'first-name'))
    last_name = _strip_tags(_extract_first_tag(author_block, 'last-name'))
    nickname = _strip_tags(_extract_first_tag(author_block, 'nickname'))
    author = (' '.join([x for x in [first_name, last_name] if x])).strip() or nickname or '佚名'

    intro = _strip_tags(_extract_first_tag(desc, 'annotation'))

    body = _extract_first_tag(xml_text, 'body')
    sections = _extract_all_tags(body, 'section')
    chapters = []
    if not sections and body:
        sections = [body]

    idx = 1
    for sec in sections:
        sec_title_raw = _extract_first_tag(sec, 'title')
        sec_title = _strip_tags(sec_title_raw).replace('\n', ' ').strip()
        if not sec_title:
            sec_title = '第 ' + str(idx) + ' 节'
        paragraphs = _extract_all_tags(sec, 'p')
        lines = []
        for p in paragraphs:
            clean_p = _strip_tags(p)
            if clean_p:
                lines.append(clean_p)
        if lines:
            chapters.append({
                'title': sec_title,
                'text': '\n\n'.join(lines)
            })
            idx += 1

    if not chapters:
        chapters.append({
            'title': title,
            'text': _strip_tags(body or xml_text) or '（空文档）'
        })

    return {
        'title': title,
        'author': author,
        'intro': intro,
        'isComic': False,
        'chapters': chapters
    }
