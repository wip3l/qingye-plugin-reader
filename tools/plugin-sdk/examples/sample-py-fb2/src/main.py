import qingye
from src.fb2_parser import parse_fb2_xml


def _is_cjk(ch):
    code = ord(ch)
    return 0x4E00 <= code <= 0x9FFF or 0x3400 <= code <= 0x4DBF


def _is_ascii_alnum(ch):
    code = ord(ch)
    return (48 <= code <= 57) or (65 <= code <= 90) or (97 <= code <= 122)


def import_fb2(meta, raw_bytes):
    file_name = meta.get('fileName', 'book.fb2')
    base_name = file_name[:-4] if file_name.lower().endswith('.fb2') else file_name
    xml_text = raw_bytes.decode('utf-8')
    qingye.log.info('Parsing FB2 file:', file_name, 'bytes=', len(raw_bytes))
    return parse_fb2_xml(xml_text, base_name)


def polish_typography(req):
    text = req.get('content', '')
    if not text:
        return {'content': ''}

    if qingye.config.get('normalizeEllipsis') is not False:
        text = text.replace('......', '……').replace('...', '…')

    if qingye.config.get('spaceCjkLatin') is not False:
        out = []
        prev = ''
        for ch in text:
            if prev:
                if (_is_cjk(prev) and _is_ascii_alnum(ch)) or (_is_ascii_alnum(prev) and _is_cjk(ch)):
                    out.append(' ')
            out.append(ch)
            prev = ch
        text = ''.join(out)

    return {'content': text}
