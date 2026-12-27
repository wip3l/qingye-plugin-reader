// Copyright (c) 2026 qingye-plugin-reader contributors
// SPDX-License-Identifier: GPL-3.0-or-later

#include "guest_engine.h"

#ifndef PK_ENABLE_THREAD
#define PK_ENABLE_THREAD 1
#endif
#ifndef PK_ENABLE_OS
#define PK_ENABLE_OS 0
#endif
#ifndef PK_NO_EXPORT_C_API
#define PK_NO_EXPORT_C_API 1
#endif
#include "pocketpy.h"

#include <atomic>
#include <chrono>
#include <cstdlib>
#include <cstring>
#include <mutex>

namespace qyplugin {

namespace {

using Clock = std::chrono::steady_clock;

// Serializes active PocketPy bytecode execution across sessions because PocketPy v1.4 shares
// pool64/pool128 and StrName interning tables, while releasing the lock during blocking host I/O!
std::mutex g_pyVmMutex;

struct PyHardAbort {
    bool timedOut = false;
    bool cancelled = false;
    bool outOfMemory = false;
};

} // namespace

} // namespace qyplugin

#include "py_wasm.inl"

namespace qyplugin {

namespace {

const char* kPyPrelude = R"PY(
import json
import sys
import _qingye_native

def _raw_call(method, meta=None, data_bytes=None):
    payload = json.dumps(meta if meta is not None else {})
    res_meta, res_bytes = _qingye_native.host_call(method, payload, data_bytes)
    parsed = json.loads(res_meta) if res_meta else None
    if res_bytes is not None:
        if isinstance(parsed, dict):
            parsed['bytes'] = res_bytes
            return parsed
        return res_bytes
    return parsed

def _qy_sleep(ms):
    # 宿主侧等待：只计墙钟、不计 CPU 预算，单次 0-10000 毫秒；用 time.sleep 会白白耗掉 CPU 预算。
    _raw_call('env.sleep', {'ms': ms})

def _with_ttl(meta, options):
    if isinstance(options, dict):
        ttl = options.get('ttlMs', options.get('ttl_ms'))
        if ttl is not None:
            meta['ttlMs'] = ttl
    return meta

class _EnvNamespace:
    def info(self):
        return _raw_call('env.info', {})
    def run(self):
        return _raw_call('env.run', {})
    def network(self):
        return _raw_call('env.network', {})
    def sleep(self, ms):
        _qy_sleep(ms)

class _ConfigNamespace:
    def get(self, key=''):
        return _raw_call('config.get', {'key': key or ''})
    def set(self, key, value):
        return _raw_call('config.set', {'key': str(key), 'value': value})

class _SecretsNamespace:
    def get(self, key):
        return _raw_call('secrets.get', {'key': str(key)})
    def set(self, key, value):
        return _raw_call('secrets.set', {'key': str(key), 'value': str(value or '')})

class _KvNamespace:
    def get(self, key, fallback=None):
        val = _raw_call('kv.get', {'key': str(key)})
        return fallback if val is None else val
    def set(self, key, value, options=None):
        meta = {'key': str(key), 'value': value}
        if isinstance(options, dict) and 'ttlMs' in options:
            meta['ttlMs'] = options['ttlMs']
        elif isinstance(options, dict) and 'ttl_ms' in options:
            meta['ttlMs'] = options['ttl_ms']
        return _raw_call('kv.set', meta)
    def delete(self, key):
        return _raw_call('kv.delete', {'key': str(key)})
    def delete_prefix(self, prefix=''):
        return _raw_call('kv.deletePrefix', {'prefix': str(prefix or '')})
    deletePrefix = delete_prefix
    def usage(self):
        return _raw_call('kv.usage', {})
    def keys(self):
        return _raw_call('kv.keys', {})

    def get_many(self, keys):
        return _raw_call('kv.getMany', {'keys': [str(k) for k in (keys or [])]})
    getMany = get_many
    def set_many(self, entries, options=None):
        return _raw_call('kv.setMany', _with_ttl({'entries': entries or {}}, options))
    setMany = set_many
    def delete_many(self, keys):
        return _raw_call('kv.deleteMany', {'keys': [str(k) for k in (keys or [])]})
    deleteMany = delete_many

class _CacheNamespace:
    def get(self, key, fallback=None):
        val = _raw_call('cache.get', {'key': str(key)})
        return fallback if val is None else val
    def set(self, key, value, options=None):
        return _raw_call('cache.set', _with_ttl({'key': str(key), 'value': value}, options))
    def get_many(self, keys):
        return _raw_call('cache.getMany', {'keys': [str(k) for k in (keys or [])]})
    getMany = get_many
    def set_many(self, entries, options=None):
        return _raw_call('cache.setMany', _with_ttl({'entries': entries or {}}, options))
    setMany = set_many
    def delete(self, key):
        return _raw_call('cache.delete', {'key': str(key)})
    def clear(self, prefix=''):
        return _raw_call('cache.clear', {'prefix': str(prefix or '')})
    def usage(self):
        return _raw_call('cache.usage', {})

class _FsNamespace:
    def read_text(self, path):
        return _raw_call('fs.readText', {'path': str(path)})
    readText = read_text

    def read_bytes(self, path):
        res = _raw_call('fs.readBytes', {'path': str(path)})
        if isinstance(res, bytes):
            return res
        if isinstance(res, dict) and 'bytes' in res:
            return res['bytes']
        return b''
    readBytes = read_bytes

    def write_text(self, path, text):
        return _raw_call('fs.writeText', {'path': str(path), 'text': str(text or '')})
    writeText = write_text

    def write_bytes(self, path, data):
        return _raw_call('fs.writeBytes', {'path': str(path)}, data)
    writeBytes = write_bytes

    def append_bytes(self, path, data):
        return _raw_call('fs.appendBytes', {'path': str(path)}, data)
    appendBytes = append_bytes

    def list(self, path='', recursive=False):
        return _raw_call('fs.list', {'path': str(path), 'recursive': bool(recursive)})

    def stat(self, path):
        return _raw_call('fs.stat', {'path': str(path)})

    def mkdir(self, path):
        return _raw_call('fs.mkdir', {'path': str(path)})

    def rename(self, src, dst):
        return _raw_call('fs.rename', {'from': str(src), 'to': str(dst)})

    def remove(self, path):
        return _raw_call('fs.remove', {'path': str(path)})

class _NetworkNamespace:
    def request_domain(self, host, reason=None, opts=None):
        if isinstance(reason, dict):
            opts, reason = reason, None
        meta = {'host': '' if host is None else str(host)}
        why = reason if reason is not None else (opts.get('reason') if isinstance(opts, dict) else None)
        if why is not None:
            meta['reason'] = str(why)
        return _raw_call('network.requestDomain', meta)
    requestDomain = request_domain
    def granted_domains(self):
        return _raw_call('network.grantedDomains', {})
    grantedDomains = granted_domains
    def revoke_domain(self, host):
        return _raw_call('network.revokeDomain', {'host': '' if host is None else str(host)})
    revokeDomain = revoke_domain

def _read_meta(handle_id, timeout_ms):
    meta = {'id': str(handle_id)}
    if isinstance(timeout_ms, dict):
        timeout_ms = timeout_ms.get('timeoutMs', timeout_ms.get('timeout_ms'))
    if timeout_ms is not None:
        meta['timeoutMs'] = timeout_ms
    return meta

class _HttpStream:
    # 宿主在读完时就收回句柄；之后再读由这里直接回答，不算错误。
    def __init__(self, head, mode):
        self.id = head['id']
        self.status = head['status']
        self.headers = head['headers']
        self.final_url = head['finalUrl']
        self.finalUrl = head['finalUrl']
        self.access_signal = head.get('accessSignal')
        self.accessSignal = self.access_signal
        self._mode = mode
        self._done = False
    def _empty(self):
        out = {'done': True, 'timedOut': False, 'status': self.status}
        if self._mode == 'sse':
            out['events'] = []
        elif self._mode == 'bytes':
            out['bytes'] = b''
        else:
            out['text'] = ''
        return out
    def read(self, timeout_ms=None):
        if self._done:
            return self._empty()
        res = _raw_call('http.read', _read_meta(self.id, timeout_ms))
        if self._mode == 'bytes' and 'bytes' not in res:
            res['bytes'] = b''
        if 'status' in res:
            self.status = res['status']
        if res['done']:
            self._done = True
        return res
    def close(self):
        self._done = True
        return _raw_call('http.close', {'id': self.id})

class _HttpBatchStream:
    def __init__(self, head):
        self.id = head['id']
        self.total = head['total']
        self._done = head['total'] == 0
    def next(self, timeout_ms=None):
        if self._done:
            return {'item': None, 'pending': 0, 'done': True}
        res = _raw_call('http.batchNext', _read_meta(self.id, timeout_ms))
        data = res.pop('bytes') if 'bytes' in res else None
        if res['item'] is not None and data is not None:
            res['item']['bytes'] = data
        if res['pending'] == 0:
            self._done = True
        return res
    def cancel(self):
        self._done = True
        return _raw_call('http.close', {'id': self.id})

class _WebSocket:
    def __init__(self, socket_id):
        self.id = socket_id
    def send(self, message):
        return _ws_send(self.id, message)
    def read(self, timeout_ms=None):
        return _ws_read(self.id, timeout_ms)
    def close(self):
        return _raw_call('ws.close', {'id': self.id})

def _ws_send(socket_id, message):
    if isinstance(message, bytes):
        return _raw_call('ws.send', {'id': str(socket_id)}, message)
    return _raw_call('ws.send', {'id': str(socket_id), 'text': str(message)})

def _ws_read(socket_id, timeout_ms=None):
    res = _raw_call('ws.read', _read_meta(socket_id, timeout_ms))
    data = res.pop('bytes') if 'bytes' in res else b''
    frames = []
    for frame in res['frames']:
        if 'text' in frame:
            frames.append({'text': frame['text']})
        else:
            start = frame['offset']
            frames.append({'bytes': data[start:start + frame['length']]})
    res['frames'] = frames
    return res

class _WsNamespace:
    def open(self, spec):
        meta = {'url': spec} if isinstance(spec, str) else dict(spec or {})
        if 'timeout_ms' in meta:
            meta['timeoutMs'] = meta.pop('timeout_ms')
        if 'cookie_mode' in meta:
            meta['cookieMode'] = meta.pop('cookie_mode')
        if 'cancel_key' in meta:
            meta['cancelKey'] = meta.pop('cancel_key')
        return _WebSocket(_raw_call('ws.open', meta)['id'])
    def send(self, socket_id, message):
        return _ws_send(socket_id, message)
    def read(self, socket_id, timeout_ms=None):
        return _ws_read(socket_id, timeout_ms)
    def close(self, socket_id):
        return _raw_call('ws.close', {'id': str(socket_id)})

class _HttpNamespace:
    def _normalize_opts(self, options):
        opts = dict(options) if isinstance(options, dict) else {}
        if 'cancel_key' in opts and 'cancelKey' not in opts:
            opts['cancelKey'] = opts.pop('cancel_key')
        if 'http_version' in opts and 'httpVersion' not in opts:
            opts['httpVersion'] = opts.pop('http_version')
        if 'max_bytes' in opts and 'maxBytes' not in opts:
            opts['maxBytes'] = opts.pop('max_bytes')
        if 'truncate_on_limit' in opts and 'truncateOnLimit' not in opts:
            opts['truncateOnLimit'] = opts.pop('truncate_on_limit')
        if 'return_partial_on_timeout' in opts and 'returnPartialOnTimeout' not in opts:
            opts['returnPartialOnTimeout'] = opts.pop('return_partial_on_timeout')
        if 'response_type' in opts and 'responseType' not in opts:
            opts['responseType'] = opts.pop('response_type')
        if 'timeout_ms' in opts and 'timeoutMs' not in opts:
            opts['timeoutMs'] = opts.pop('timeout_ms')
        if 'min_interval_ms' in opts and 'minIntervalMs' not in opts:
            opts['minIntervalMs'] = opts.pop('min_interval_ms')
        if 'cookie_mode' in opts and 'cookieMode' not in opts:
            opts['cookieMode'] = opts.pop('cookie_mode')
        if 'throw_on_error' in opts and 'throwOnError' not in opts:
            opts['throwOnError'] = opts.pop('throw_on_error')
        return opts
    def request(self, options=None, body_bytes=None):
        return _raw_call('http.request', self._normalize_opts(options), body_bytes)
    def get(self, url, options=None):
        opts = self._normalize_opts(options)
        opts['url'] = str(url)
        opts['method'] = 'GET'
        return _raw_call('http.request', opts)
    def post(self, url, body=None, options=None):
        opts = self._normalize_opts(options)
        opts['url'] = str(url)
        opts['method'] = 'POST'
        if isinstance(body, bytes):
            return _raw_call('http.request', opts, body)
        opts['body'] = body
        return _raw_call('http.request', opts)
    def batch(self, requests, options=None):
        norm = []
        for item in (requests or []):
            if isinstance(item, str):
                norm.append({'url': item, 'method': 'GET'})
            elif isinstance(item, dict):
                norm.append(self._normalize_opts(item))
        meta = {'requests': norm}
        if isinstance(options, dict) and 'concurrency' in options:
            meta['concurrency'] = options['concurrency']
        if isinstance(options, dict):
            interval = options.get('minIntervalMs', options.get('min_interval_ms'))
            if interval is not None:
                meta['minIntervalMs'] = interval
            cancel_key = options.get('cancelKey', options.get('cancel_key'))
            if cancel_key:
                meta['cancelKey'] = str(cancel_key)
        results = _raw_call('http.batch', meta) or []
        for entry in results:
            if isinstance(entry, dict) and entry.get('bytesBase64'):
                decoded = _raw_call('crypto.base64Decode', {'text': str(entry['bytesBase64'])})
                entry['bytes'] = decoded if isinstance(decoded, bytes) else (decoded.get('bytes', b'') if isinstance(decoded, dict) else b'')
                del entry['bytesBase64']
        return results
    all = batch
    def batch_stream(self, requests, options=None):
        meta = self._normalize_opts(options)
        meta['requests'] = [
            {'url': item, 'method': 'GET'} if isinstance(item, str) else self._normalize_opts(item)
            for item in (requests or [])
        ]
        return _HttpBatchStream(_raw_call('http.batchOpen', meta))
    batchStream = batch_stream
    def stream(self, url, options=None):
        opts = self._normalize_opts(options)
        opts['url'] = str(url)
        body = opts.pop('body') if isinstance(opts.get('body'), bytes) else None
        return _HttpStream(_raw_call('http.open', opts, body), opts.get('mode') or 'text')
    def download(self, url, path, options=None):
        opts = self._normalize_opts(options)
        opts['url'] = str(url)
        opts['path'] = str(path)
        body = opts.pop('body') if isinstance(opts.get('body'), bytes) else None
        return _raw_call('http.download', opts, body)
    def cancel(self, cancel_key):
        return _raw_call('http.cancel', {'cancelKey': str(cancel_key or '')})
    def cookie_names(self, url):
        return _raw_call('http.cookieNames', {'url': str(url or '')})
    cookieNames = cookie_names
    def clear_cookies(self, url=None):
        return _raw_call('http.clearCookies', {'url': str(url)} if url else {})
    clearCookies = clear_cookies

class _ParserNamespace:
    def css(self, html, rule):
        return _raw_call('parser.css', {'html': str(html or ''), 'rule': str(rule)})
    def css_all(self, html, rule):
        return _raw_call('parser.cssAll', {'html': str(html or ''), 'rule': str(rule)})
    cssAll = css_all
    def xpath(self, html, expr):
        return _raw_call('parser.xpath', {'html': str(html or ''), 'expr': str(expr)})
    def jsonpath(self, data, expr):
        raw = data if isinstance(data, str) else json.dumps(data)
        return _raw_call('parser.jsonpath', {'json': raw, 'expr': str(expr)})
    def regex(self, text, pattern, replacement=None):
        return _raw_call('parser.regex', {'text': str(text or ''), 'pattern': str(pattern), 'replacement': replacement})

class _CryptoNamespace:
    def hash(self, algorithm, data):
        if isinstance(data, bytes):
            return _raw_call('crypto.hash', {'algorithm': str(algorithm)}, data)
        return _raw_call('crypto.hash', {'algorithm': str(algorithm), 'text': str(data)})
    def hmac(self, algorithm, key, data):
        meta = {'algorithm': str(algorithm)}
        if isinstance(key, dict):
            if 'base64' in key:
                meta['keyBase64'] = str(key['base64'])
            elif 'hex' in key:
                meta['keyHex'] = str(key['hex'])
            else:
                meta['key'] = str(key.get('utf8', ''))
        else:
            meta['key'] = str(key)
        if isinstance(data, bytes):
            return _raw_call('crypto.hmac', meta, data)
        meta['text'] = str(data)
        return _raw_call('crypto.hmac', meta)
    def aes_encrypt(self, options, plain_bytes):
        return _raw_call('crypto.aesEncrypt', options or {}, plain_bytes)
    aesEncrypt = aes_encrypt
    def aes_decrypt(self, options, cipher_bytes):
        return _raw_call('crypto.aesDecrypt', options or {}, cipher_bytes)
    aesDecrypt = aes_decrypt
    def base64_encode(self, data):
        if isinstance(data, bytes):
            return _raw_call('crypto.base64Encode', {}, data)
        return _raw_call('crypto.base64Encode', {'text': str(data)})
    base64Encode = base64_encode
    def base64_decode(self, b64_text):
        res = _raw_call('crypto.base64Decode', {'text': str(b64_text or '')})
        if isinstance(res, bytes):
            return res
        if isinstance(res, dict) and 'bytes' in res:
            return res['bytes']
        return b''
    base64Decode = base64_decode

class _ReaderNamespace:
    def get_book_context(self):
        return _raw_call('reader.getBookContext', {})
    getBookContext = get_book_context
    def get_last_book_context(self):
        return _raw_call('reader.getLastBookContext', {})
    getLastBookContext = get_last_book_context
    def get_toc(self, book_url='', offset=0, limit=None):
        meta = {'bookUrl': str(book_url or ''), 'offset': int(offset)}
        if limit is not None:
            meta['limit'] = int(limit)
        return _raw_call('reader.getToc', meta)
    getToc = get_toc
    def get_book_info(self, book_url=''):
        return _raw_call('reader.getBookInfo', {'bookUrl': str(book_url or '')})
    getBookInfo = get_book_info
    def get_chapter_text(self, chapter_index, book_url='', masked=False):
        return _raw_call('reader.getChapterText', {
            'chapterIndex': int(chapter_index), 'bookUrl': str(book_url or ''), 'masked': bool(masked)
        })
    getChapterText = get_chapter_text
    def peek_chapters(self, chapter_indexes, book_url='', masked=False):
        return _raw_call('reader.peekChapters', {
            'chapterIndexes': [int(i) for i in chapter_indexes], 'bookUrl': str(book_url or ''), 'masked': bool(masked)
        })
    peekChapters = peek_chapters
    def get_content_task(self, chapter_index=None):
        return _raw_call('reader.getContentTask', {} if chapter_index is None else {'chapterIndex': int(chapter_index)})
    getContentTask = get_content_task
    def invalidate_content(self, chapter_index=None, scope=None):
        meta = {}
        if chapter_index is not None:
            meta['chapterIndex'] = int(chapter_index)
        if scope is not None:
            meta['scope'] = str(scope)
        return _raw_call('reader.invalidateContent', meta)
    invalidateContent = invalidate_content
    def set_style_rules(self, rules, book_url=None):
        meta = {'rules': list(rules or [])}
        if book_url is not None:
            meta['bookUrl'] = str(book_url)
        return _raw_call('reader.setStyleRules', meta)
    setStyleRules = set_style_rules
    def get_style_rules(self):
        return _raw_call('reader.getStyleRules', {})
    getStyleRules = get_style_rules
    def pick_font(self, label=None):
        return _raw_call('reader.pickFont', {} if label is None else {'label': str(label)})
    pickFont = pick_font
    def get_annotations(self, chapter_index=-1):
        return _raw_call('reader.getAnnotations', {'chapterIndex': int(chapter_index)})
    getAnnotations = get_annotations
    def list_annotations(self, book_url='', start=None, end=None, updated_since=None, excerpt_only=False,
                         include_unlisted=False, offset=0, limit=100):
        return _raw_call('reader.listAnnotations', {
            'bookUrl': str(book_url or ''), 'from': start, 'to': end, 'updatedSince': updated_since,
            'excerptOnly': bool(excerpt_only), 'includeUnlisted': bool(include_unlisted),
            'offset': int(offset), 'limit': int(limit)
        })
    listAnnotations = list_annotations
    def add_annotation(self, spec):
        return _raw_call('reader.addAnnotation', spec or {})
    addAnnotation = add_annotation
    def delete_annotation(self, ann_id):
        return _raw_call('reader.deleteAnnotation', {'id': str(ann_id or '')})
    deleteAnnotation = delete_annotation
    def add_annotations(self, specs):
        return _raw_call('reader.addAnnotations', {'annotations': list(specs or [])})
    addAnnotations = add_annotations
    def delete_annotations(self, ids):
        return _raw_call('reader.deleteAnnotations', {'ids': [str(i) for i in (ids or [])]})
    deleteAnnotations = delete_annotations
    def update_annotation(self, ann_id, patch):
        meta = dict(patch or {})
        meta['id'] = str(ann_id or '')
        return _raw_call('reader.updateAnnotation', meta)
    updateAnnotation = update_annotation
    def update_annotations(self, updates):
        return _raw_call('reader.updateAnnotations', {'updates': list(updates or [])})
    updateAnnotations = update_annotations
    def get_bookmarks(self):
        return _raw_call('reader.getBookmarks', {})
    getBookmarks = get_bookmarks
    def add_bookmark(self, spec):
        return _raw_call('reader.addBookmark', spec or {})
    addBookmark = add_bookmark

class _BookshelfNamespace:
    def list(self, offset=0, limit=100, started_only=False, include_read_time=False):
        return _raw_call('bookshelf.list', {
            'offset': int(offset), 'limit': int(limit),
            'startedOnly': bool(started_only), 'includeReadTime': bool(include_read_time)
        })
    def has(self, book_url):
        return _raw_call('bookshelf.has', {'bookUrl': str(book_url or '')})
    def get_reading_stats(self, start=None, end=None, book_url='', include_hours=False, include_books=False):
        return _raw_call('bookshelf.getReadingStats', {
            'from': start, 'to': end, 'bookUrl': str(book_url or ''),
            'includeHours': bool(include_hours), 'includeBooks': bool(include_books)
        })
    getReadingStats = get_reading_stats
    def get_reading_sessions(self, start=None, end=None, book_url='', offset=0, limit=100):
        return _raw_call('bookshelf.getReadingSessions', {
            'from': start, 'to': end, 'bookUrl': str(book_url or ''), 'offset': int(offset), 'limit': int(limit)
        })
    getReadingSessions = get_reading_sessions
    def open_book(self, book_url, chapter_index=None, quote=None):
        meta = {'bookUrl': str(book_url or '')}
        if chapter_index is not None:
            meta['chapterIndex'] = int(chapter_index)
        if quote is not None:
            meta['quote'] = quote
        return _raw_call('bookshelf.openBook', meta)
    openBook = open_book

class _SourceNamespace:
    def restore(self):
        return _raw_call('source.restore', {})
    def get_summary(self):
        return _raw_call('source.getSummary', {})
    getSummary = get_summary
    def open_route(self, target):
        return _raw_call('source.openRoute', {'target': str(target or '')})
    openRoute = open_route
    def open_search(self, keyword):
        return _raw_call('source.openSearch', {'keyword': '' if keyword is None else str(keyword)})
    openSearch = open_search
    def invalidate(self, source_id=None):
        if source_id is None or source_id == '':
            return _raw_call('source.invalidate', {})
        return _raw_call('source.invalidate', {'sourceId': str(source_id)})
    def list(self):
        return _raw_call('source.list', {})
    def explore_menus(self, source_id):
        return _raw_call('source.exploreMenus', {'sourceId': str(source_id or '')})
    exploreMenus = explore_menus
    def explore_filters(self, source_id):
        return _raw_call('source.exploreFilters', {'sourceId': str(source_id or '')})
    exploreFilters = explore_filters
    def set_explore_filter(self, source_id, title, option):
        return _raw_call('source.setExploreFilter', {
            'sourceId': str(source_id or ''),
            'title': '' if title is None else str(title),
            'option': '' if option is None else str(option)
        })
    setExploreFilter = set_explore_filter
    def explore(self, source_id, menu_id, page=None, opts=None, url=None, filters=None):
        if isinstance(page, dict):
            opts, page = page, page.get('page')
        o = opts if isinstance(opts, dict) else {}
        meta = {'sourceId': str(source_id or ''), 'menuId': str(menu_id or '')}
        if page is not None:
            meta['page'] = int(page)
        u = url if url is not None else o.get('url')
        f = filters if filters is not None else o.get('filters')
        if u is not None:
            meta['url'] = str(u)
        if f is not None:
            meta['filters'] = f
        return _raw_call('source.explore', meta)
    def search(self, keyword, opts=None):
        o = opts if isinstance(opts, dict) else {}
        meta = {'keyword': '' if keyword is None else str(keyword)}
        ids = o.get('sourceIds', o.get('source_ids'))
        if isinstance(ids, list) or isinstance(ids, tuple):
            meta['sourceIds'] = [str(i or '') for i in ids]
        for key, alias in (('page', 'page'), ('limit', 'limit'), ('timeoutMs', 'timeout_ms')):
            val = o.get(key, o.get(alias))
            if val is not None:
                meta[key] = int(val)
        return _raw_call('source.search', meta)
    def open_book(self, target, start_read=None, chapter_index=None, chapter_url=None):
        meta = {'book': target} if isinstance(target, dict) else {'itemId': str(target or '')}
        if start_read is not None:
            meta['startRead'] = bool(start_read)
        if chapter_index is not None:
            meta['chapterIndex'] = int(chapter_index)
        if chapter_url is not None:
            meta['chapterUrl'] = str(chapter_url)
        return _raw_call('source.openBook', meta)
    openBook = open_book

class _PluginNamespace:
    def get_summary(self):
        return _raw_call('plugin.getSummary', {})
    getSummary = get_summary
    def open_route(self, target, options=None):
        meta = dict(options) if isinstance(options, dict) else {}
        if 'plugin_id' in meta and 'pluginId' not in meta:
            meta['pluginId'] = meta.pop('plugin_id')
        if 'install_url' in meta and 'installUrl' not in meta:
            meta['installUrl'] = meta.pop('install_url')
        if 'source_label' in meta and 'sourceLabel' not in meta:
            meta['sourceLabel'] = meta.pop('source_label')
        meta['target'] = '' if target is None else str(target)
        return _raw_call('plugin.openRoute', meta)
    openRoute = open_route
    def install(self, spec=None, data_bytes=None):
        meta = dict(spec) if isinstance(spec, dict) else {}
        if 'data_path' in meta and 'dataPath' not in meta:
            meta['dataPath'] = meta.pop('data_path')
        if 'source_label' in meta and 'sourceLabel' not in meta:
            meta['sourceLabel'] = meta.pop('source_label')
        spec_bytes = meta.pop('bytes', None)
        bin_data = data_bytes if data_bytes is not None else (spec_bytes if isinstance(spec_bytes, bytes) else None)
        return _raw_call('plugin.install', meta, bin_data)

class _SyncNamespace:
    def get_summary(self):
        return _raw_call('sync.getSummary', {})
    getSummary = get_summary
    def open_route(self, target):
        return _raw_call('sync.openRoute', {'target': str(target or '')})
    openRoute = open_route
    def sync_now(self):
        return _raw_call('sync.syncNow', {})
    syncNow = sync_now

class _AccountNamespace:
    def get_summary(self):
        return _raw_call('account.getSummary', {})
    getSummary = get_summary
    def open_route(self, target):
        return _raw_call('account.openRoute', {'target': str(target or '')})
    openRoute = open_route
    def logout(self):
        return _raw_call('account.logout', {})

class _MimoNamespace:
    def get_summary(self):
        return _raw_call('mimo.getSummary', {})
    getSummary = get_summary
    def open_route(self, target):
        return _raw_call('mimo.openRoute', {'target': str(target or '')})
    openRoute = open_route
    def set_enabled(self, enabled):
        return _raw_call('mimo.setEnabled', {'enabled': bool(enabled)})
    setEnabled = set_enabled
    def clear_cache(self):
        return _raw_call('mimo.clearCache', {})
    clearCache = clear_cache

class _CastNamespace:
    def get_summary(self):
        return _raw_call('cast.getSummary', {})
    getSummary = get_summary
    def open_route(self, target):
        return _raw_call('cast.openRoute', {'target': str(target or '')})
    openRoute = open_route
    def set_enabled(self, enabled):
        return _raw_call('cast.setEnabled', {'enabled': bool(enabled)})
    setEnabled = set_enabled

class _AiSuperResNamespace:
    def get_summary(self):
        return _raw_call('aiSuperRes.getSummary', {})
    getSummary = get_summary
    def open_route(self, target):
        return _raw_call('aiSuperRes.openRoute', {'target': str(target or '')})
    openRoute = open_route

class _AiColorNamespace:
    def get_summary(self):
        return _raw_call('aiColor.getSummary', {})
    getSummary = get_summary
    def open_route(self, target):
        return _raw_call('aiColor.openRoute', {'target': str(target or '')})
    openRoute = open_route

class _AiTranslateNamespace:
    def get_summary(self):
        return _raw_call('aiTranslate.getSummary', {})
    getSummary = get_summary
    def open_route(self, target):
        return _raw_call('aiTranslate.openRoute', {'target': str(target or '')})
    openRoute = open_route

class _AiSubtitleNamespace:
    def get_summary(self):
        return _raw_call('aiSubtitle.getSummary', {})
    getSummary = get_summary
    def open_route(self, target):
        return _raw_call('aiSubtitle.openRoute', {'target': str(target or '')})
    openRoute = open_route

class _EyeTurnNamespace:
    def get_summary(self):
        return _raw_call('eyeTurn.getSummary', {})
    getSummary = get_summary
    def open_route(self, target):
        return _raw_call('eyeTurn.openRoute', {'target': str(target or '')})
    openRoute = open_route

class _SpeechNamespace:
    def speak(self, text, lang='', rate=1.0, pitch=1.0, voice_id=''):
        opts = text if isinstance(text, dict) else (lang if isinstance(lang, dict) else None)
        if opts is not None:
            text = opts.get('text') if isinstance(text, dict) else text
            lang = opts.get('lang')
            rate = opts.get('rate', rate)
            pitch = opts.get('pitch', pitch)
            voice_id = opts.get('voiceId', opts.get('voice_id'))
        res = _raw_call('speech.speak', {'text': str(text or ''), 'lang': str(lang or ''), 'rate': float(rate), 'pitch': float(pitch), 'voiceId': str(voice_id or '')})
        if res.get('code'):
            raise RuntimeError(res['code'] + ': ' + str(res.get('message') or ''))
        return {'id': res['id'], 'voiceId': res.get('voiceId')}
    def stop(self):
        return _raw_call('speech.stop', {})
    def get_state(self):
        return _raw_call('speech.getState', {})
    getState = get_state
    def get_voices(self):
        return _raw_call('speech.getVoices', {})
    getVoices = get_voices

class _TtsNamespace:
    def refresh_voices(self):
        return _raw_call('tts.refreshVoices', {})
    refreshVoices = refresh_voices

class _AudioAmbientNamespace:
    def play(self, spec):
        return _raw_call('audio.ambient.play', spec or {})
    def set_volume(self, track_id, volume):
        return _raw_call('audio.ambient.setVolume', {'id': str(track_id or ''), 'volume': float(volume)})
    setVolume = set_volume
    def set_master_volume(self, volume):
        return _raw_call('audio.ambient.setMasterVolume', {'volume': float(volume)})
    setMasterVolume = set_master_volume
    def pause(self):
        return _raw_call('audio.ambient.pause', {})
    def resume(self):
        return _raw_call('audio.ambient.resume', {})
    def stop(self, track_id=None):
        return _raw_call('audio.ambient.stop', {} if track_id is None else {'id': str(track_id)})
    def set_follow_primary(self, enabled):
        return _raw_call('audio.ambient.setFollowPrimary', {'enabled': bool(enabled)})
    setFollowPrimary = set_follow_primary
    def set_timer(self, minutes):
        return _raw_call('audio.ambient.setTimer', {'minutes': int(minutes or 0)})
    setTimer = set_timer
    def get_state(self):
        return _raw_call('audio.ambient.getState', {})
    getState = get_state

class _AudioPlayerNamespace:
    def play(self, spec):
        return _raw_call('audio.player.play', spec or {})
    def pause(self):
        return _raw_call('audio.player.pause', {})
    def resume(self):
        return _raw_call('audio.player.resume', {})
    def toggle(self):
        return _raw_call('audio.player.toggle', {})
    def stop(self):
        return _raw_call('audio.player.stop', {})
    def seek(self, position_ms):
        return _raw_call('audio.player.seek', {'positionMs': int(position_ms or 0)})
    def seek_by(self, delta_ms):
        return _raw_call('audio.player.seekBy', {'deltaMs': int(delta_ms or 0)})
    seekBy = seek_by
    def next(self):
        return _raw_call('audio.player.next', {})
    def previous(self):
        return _raw_call('audio.player.previous', {})
    def jump_to(self, index, position_ms=None):
        meta = {'index': int(index or 0)}
        if position_ms is not None:
            meta['positionMs'] = int(position_ms)
        return _raw_call('audio.player.jumpTo', meta)
    jumpTo = jump_to
    def set_queue(self, tracks, index=None):
        meta = {'tracks': list(tracks) if tracks else []}
        if index is not None:
            meta['index'] = int(index)
        return _raw_call('audio.player.setQueue', meta)
    setQueue = set_queue
    def set_speed(self, speed):
        return _raw_call('audio.player.setSpeed', {'speed': float(speed or 1.0)})
    setSpeed = set_speed
    def set_timer(self, minutes, fade_out_seconds=0):
        return _raw_call('audio.player.setTimer', {'minutes': int(minutes or 0), 'fadeOutSeconds': float(fade_out_seconds or 0)})
    setTimer = set_timer
    def set_volume(self, volume):
        return _raw_call('audio.player.setVolume', {'volume': float(volume)})
    setVolume = set_volume
    def update_track_source(self, index, spec):
        meta = dict(spec or {})
        meta['index'] = int(index)
        return _raw_call('audio.player.updateTrackSource', meta)
    updateTrackSource = update_track_source
    def get_state(self):
        return _raw_call('audio.player.getState', {})
    getState = get_state
    def set_level_sampling(self, enabled=True, interval_ms=None):
        if isinstance(enabled, dict):
            meta = {'enabled': bool(enabled.get('enabled', False))}
            iv = enabled.get('intervalMs', enabled.get('interval_ms'))
            if iv is not None:
                meta['intervalMs'] = int(iv)
            return _raw_call('audio.player.setLevelSampling', meta)
        meta = {'enabled': bool(enabled)}
        if interval_ms is not None:
            meta['intervalMs'] = int(interval_ms)
        return _raw_call('audio.player.setLevelSampling', meta)
    setLevelSampling = set_level_sampling

class _AudioNamespace:
    ambient = _AudioAmbientNamespace()
    player = _AudioPlayerNamespace()

class _VideoPlayerNamespace:
    def play(self, spec):
        return _raw_call('video.player.play', spec or {})
    def pause(self):
        return _raw_call('video.player.pause', {})
    def resume(self):
        return _raw_call('video.player.resume', {})
    def toggle(self):
        return _raw_call('video.player.toggle', {})
    def stop(self):
        return _raw_call('video.player.stop', {})
    def seek(self, position_ms):
        return _raw_call('video.player.seek', {'positionMs': int(position_ms or 0)})
    def seek_by(self, delta_ms):
        return _raw_call('video.player.seekBy', {'deltaMs': int(delta_ms or 0)})
    seekBy = seek_by
    def next(self):
        return _raw_call('video.player.next', {})
    def previous(self):
        return _raw_call('video.player.previous', {})
    def jump_to(self, index, position_ms=None):
        meta = {'index': int(index or 0)}
        if position_ms is not None:
            meta['positionMs'] = int(position_ms)
        return _raw_call('video.player.jumpTo', meta)
    jumpTo = jump_to
    def set_queue(self, tracks, index=None):
        meta = {'tracks': list(tracks) if tracks else []}
        if index is not None:
            meta['index'] = int(index)
        return _raw_call('video.player.setQueue', meta)
    setQueue = set_queue
    def set_speed(self, speed):
        return _raw_call('video.player.setSpeed', {'speed': float(speed or 1.0)})
    setSpeed = set_speed
    def set_muted(self, muted):
        return _raw_call('video.player.setMuted', {'muted': bool(muted)})
    setMuted = set_muted
    def set_subtitles(self, lang=''):
        return _raw_call('video.player.setSubtitles', {'lang': '' if lang is None else str(lang)})
    setSubtitles = set_subtitles
    def update_track_source(self, index, spec=None):
        meta = dict(spec) if isinstance(spec, dict) else {}
        if 'expires_at' in meta and 'expiresAt' not in meta:
            meta['expiresAt'] = meta.pop('expires_at')
        if 'data_path' in meta and 'dataPath' not in meta:
            meta['dataPath'] = meta.pop('data_path')
        if 'asset_path' in meta and 'assetPath' not in meta:
            meta['assetPath'] = meta.pop('asset_path')
        meta['index'] = int(index or 0)
        return _raw_call('video.player.updateTrackSource', meta)
    updateTrackSource = update_track_source
    def get_state(self):
        return _raw_call('video.player.getState', {})
    getState = get_state

class _VideoNamespace:
    player = _VideoPlayerNamespace()

class _UiNamespace:
    def toast(self, message):
        return _raw_call('ui.toast', {'message': str(message or '')})
    def open_panel(self, spec):
        return _raw_call('ui.openPanel', spec or {})
    openPanel = open_panel
    def post_panel_message(self, data):
        return _raw_call('ui.postPanelMessage', {'data': data})
    postPanelMessage = post_panel_message
    def emit_search(self, items):
        return _raw_call('ui.emitSearch', {'items': list(items) if items else []})
    emitSearch = emit_search
    def verify_web(self, spec):
        return _raw_call('ui.verifyWeb', spec or {})
    verifyWeb = verify_web
    def login_web(self, spec=None, **kwargs):
        meta = dict(spec or {})
        meta.update(kwargs)
        for snake, camel in (('cookie_names', 'cookieNames'), ('storage_keys', 'storageKeys'),
                             ('cookie_url', 'cookieUrl'), ('callback_url_prefix', 'callbackUrlPrefix')):
            if snake in meta and camel not in meta:
                meta[camel] = meta.pop(snake)
        return _raw_call('ui.loginWeb', meta)
    loginWeb = login_web
    def pick_file(self, spec=None):
        res = _raw_call('ui.pickFile', spec or {})
        if not spec or spec.get('multiple') is not True:
            return res
        out = []
        data = res.get('bytes') or b''
        for item in res.get('files', []):
            if 'offset' in item:
                start = item['offset']
                item = {'name': item['name'], 'size': item['size'], 'bytes': data[start:start + item['length']]}
            out.append(item)
        return out
    pickFile = pick_file
    def haptic(self, strength='light'):
        return _raw_call('ui.haptic', {'strength': 'heavy' if strength == 'heavy' else 'light'})
    def save_file(self, spec, data=None):
        return _raw_call('ui.saveFile', spec or {}, data)
    saveFile = save_file
    def share(self, spec, data=None):
        return _raw_call('ui.share', spec or {}, data)
    def copy_text(self, text):
        return _raw_call('ui.copyText', {'text': str(text or '')})
    copyText = copy_text
    def read_text(self, options=None):
        return _raw_call('ui.readText', options if isinstance(options, dict) else {})
    readText = read_text
    def open_url(self, url, options=None):
        meta = dict(options) if isinstance(options, dict) else {}
        meta['url'] = '' if url is None else str(url)
        return _raw_call('ui.openUrl', meta)
    openUrl = open_url

class _UiTabsNamespace:
    def get_bottom_bar(self):
        return _raw_call('ui.tabs.getBottomBar', {})
    getBottomBar = get_bottom_bar
    def is_mounted(self, tab_id=None):
        return _raw_call('ui.tabs.isMounted', {'tabId': '' if tab_id is None else str(tab_id)})
    isMounted = is_mounted
    def open_settings(self):
        return _raw_call('ui.tabs.openSettings', {})
    openSettings = open_settings

_UiNamespace.tabs = _UiTabsNamespace()

class _LogNamespace:
    def info(self, *args):
        return _raw_call('log.write', {'level': 'info', 'message': ' '.join([str(x) for x in args])})
    def warn(self, *args):
        return _raw_call('log.write', {'level': 'warn', 'message': ' '.join([str(x) for x in args])})
    def error(self, *args):
        return _raw_call('log.write', {'level': 'error', 'message': ' '.join([str(x) for x in args])})

class _QingyeModule:
    raw_call = staticmethod(_raw_call)
    def sleep(self, ms):
        _qy_sleep(ms)
    env = _EnvNamespace()
    config = _ConfigNamespace()
    secrets = _SecretsNamespace()
    kv = _KvNamespace()
    cache = _CacheNamespace()
    fs = _FsNamespace()
    http = _HttpNamespace()
    ws = _WsNamespace()
    network = _NetworkNamespace()
    parser = _ParserNamespace()
    crypto = _CryptoNamespace()
    reader = _ReaderNamespace()
    bookshelf = _BookshelfNamespace()
    source = _SourceNamespace()
    plugin = _PluginNamespace()
    sync = _SyncNamespace()
    account = _AccountNamespace()
    mimo = _MimoNamespace()
    cast = _CastNamespace()
    aiSuperRes = _AiSuperResNamespace()
    ai_super_res = aiSuperRes
    aiColor = _AiColorNamespace()
    ai_color = aiColor
    aiTranslate = _AiTranslateNamespace()
    ai_translate = aiTranslate
    aiSubtitle = _AiSubtitleNamespace()
    ai_subtitle = aiSubtitle
    eyeTurn = _EyeTurnNamespace()
    eye_turn = eyeTurn
    speech = _SpeechNamespace()
    tts = _TtsNamespace()
    audio = _AudioNamespace()
    video = _VideoNamespace()
    ui = _UiNamespace()
    log = _LogNamespace()

def __qy_dispatch(fn, json_arg, bin_arg):
    arg = json.loads(json_arg) if json_arg else {}
    res = fn(arg) if bin_arg is None else fn(arg, bin_arg)
    if isinstance(res, bytes):
        return ('null', res)
    if isinstance(res, dict) and '__bytes' in res and isinstance(res['__bytes'], bytes):
        b = res['__bytes']
        copy_dict = {}
        for k in res:
            if k != '__bytes':
                copy_dict[k] = res[k]
        return (json.dumps(copy_dict), b)
    return (json.dumps(res), None)
)PY";

class PocketPyGuestEngine;
thread_local PocketPyGuestEngine* t_activePyGuest = nullptr;

class PocketPyGuestEngine final : public GuestEngine {
public:
    ~PocketPyGuestEngine() override
    {
        std::lock_guard<std::mutex> lock(g_pyVmMutex);
        if (wasmState_) {
            wasmState_->shutdown();
        }
        delete vm_;
        vm_ = nullptr;
        wasmState_.reset();
        wasmEngine_.reset();
    }

    bool initialize(
        const std::string& pluginRoot,
        size_t memoryLimitBytes,
        size_t /*stackLimitBytes*/,
        HostInvoker invoker,
        std::string& errorOut) override
    {
        pluginRoot_ = pluginRoot;
        memoryLimitBytes_ = memoryLimitBytes;
        invoker_ = std::move(invoker);

        std::lock_guard<std::mutex> lock(g_pyVmMutex);
        t_activePyGuest = this;
        try {
            vm_ = new pkpy::VM(false);
            vm_->_ceval_on_step = &PocketPyGuestEngine::OnStep;
            vm_->_import_handler = &PocketPyGuestEngine::OnImport;
            vm_->_stdout = &PocketPyGuestEngine::OnStdout;
            vm_->_stderr = &PocketPyGuestEngine::OnStderr;

            pkpy::PyVar nativeMod = vm_->new_module("_qingye_native");
            vm_->bind_func(nativeMod, "host_call", 3, &PocketPyGuestEngine::NativeHostCall);

            deadline_ = Clock::now() + std::chrono::milliseconds(5000);
            stepCount_ = 0;

            wasmEngine_ = std::make_shared<WasmEngine>(
                memoryLimitBytes,
                [this]() -> WasmInterruptStatus {
                    if (interrupted_.load()) {
                        return WasmInterruptStatus::Cancelled;
                    }
                    if (Clock::now() >= deadline_) {
                        return WasmInterruptStatus::TimedOut;
                    }
                    return WasmInterruptStatus::None;
                });
            wasmState_ = InstallPocketPyWebAssembly(vm_, wasmEngine_);

            pkpy::CodeObject_ preCo = vm_->compile(kPyPrelude, "<qingye-py-prelude>", pkpy::EXEC_MODE);
            vm_->_exec(preCo, vm_->_main);

            pkpy::PyVar qyMod = vm_->new_module("qingye");
            pkpy::PyVar clsObj = vm_->_main->attr().try_get("_QingyeModule");
            pkpy::PyVar inst = vm_->call(clsObj);
            for (const char* attrName : {
                     "raw_call", "sleep", "env", "config", "secrets", "kv", "cache", "fs",
                     "http", "ws", "network", "parser", "crypto", "reader", "bookshelf", "source", "plugin", "sync",
                     "account", "mimo", "cast",
                     "aiSuperRes", "ai_super_res",
                     "aiColor", "ai_color",
                     "aiTranslate", "ai_translate",
                     "aiSubtitle", "ai_subtitle",
                     "eyeTurn", "eye_turn",
                     "speech", "tts", "audio", "video", "ui", "log" }) {
                qyMod->attr().set(attrName, vm_->getattr(inst, attrName));
            }
            pkpy::PyVar wasmNsCls = vm_->_main->attr().try_get("_WasmNamespace");
            if (wasmNsCls != nullptr) {
                qyMod->attr().set("wasm", vm_->call(wasmNsCls));
            }
        } catch (const pkpy::Exception& e) {
            errorOut = e.summary().str();
            t_activePyGuest = nullptr;
            return false;
        } catch (const std::exception& e) {
            errorOut = e.what();
            t_activePyGuest = nullptr;
            return false;
        }
        t_activePyGuest = nullptr;
        return true;
    }

    bool loadEntry(
        const std::string& entryRelPath,
        int cpuTimeoutMs,
        std::string& errorOut,
        bool& timedOut,
        bool& cancelled) override
    {
        std::string cleanRel;
        if (!NormalizeSafeRelativePath("", entryRelPath, cleanRel)) {
            errorOut = "invalid Python entry path: " + entryRelPath;
            return false;
        }
        std::string source;
        if (!ReadPluginTextFile(pluginRoot_, cleanRel, source, errorOut)) {
            return false;
        }

        std::lock_guard<std::mutex> lock(g_pyVmMutex);
        t_activePyGuest = this;
        clearInterrupt();
        stepCount_ = 0;
        deadline_ = Clock::now() + std::chrono::milliseconds(cpuTimeoutMs);

        try {
            pkpy::CodeObject_ co = vm_->compile(source, cleanRel, pkpy::EXEC_MODE);
            vm_->_exec(co, vm_->_main);
            t_activePyGuest = nullptr;
            return true;
        } catch (const PyHardAbort& ab) {
            ResetVmStacks();
            timedOut = ab.timedOut;
            cancelled = ab.cancelled;
            errorOut = ab.cancelled ? "plugin execution cancelled"
                : (ab.outOfMemory ? "Python plugin exceeded memory limit" : "plugin CPU budget exceeded");
        } catch (const pkpy::Exception& e) {
            ResetVmStacks();
            errorOut = e.summary().str();
        } catch (const std::exception& e) {
            ResetVmStacks();
            errorOut = e.what();
        }
        t_activePyGuest = nullptr;
        return false;
    }

    bool invoke(
        const std::string& exportName,
        const HostPayload& input,
        int cpuTimeoutMs,
        HostPayload& output,
        std::string& errorOut,
        bool& timedOut,
        bool& cancelled) override
    {
        std::lock_guard<std::mutex> lock(g_pyVmMutex);
        t_activePyGuest = this;
        clearInterrupt();
        stepCount_ = 0;
        deadline_ = Clock::now() + std::chrono::milliseconds(cpuTimeoutMs);

        try {
            pkpy::VM* vm = vm_;
            pkpy::PyVar fn = vm->_main->attr().try_get(exportName.c_str());
            if (fn == nullptr) {
                errorOut = "exported Python function not found: " + exportName;
                t_activePyGuest = nullptr;
                return false;
            }
            pkpy::PyVar dispatcher = vm->_main->attr().try_get("__qy_dispatch");
            const std::string& jsonStr = input.metaJson.empty() ? "{}" : input.metaJson;
            pkpy::PyVar pyJson = pkpy::VAR(pkpy::Str(jsonStr));
            pkpy::PyVar pyBin = vm->None;
            if (input.hasBytes) {
                auto* copy = new unsigned char[input.bytes.size() ? input.bytes.size() : 1];
                if (!input.bytes.empty()) {
                    std::memcpy(copy, input.bytes.data(), input.bytes.size());
                }
                pyBin = pkpy::VAR(pkpy::Bytes(copy, static_cast<int>(input.bytes.size())));
            }

            pkpy::PyVar tupleRes = vm->call(dispatcher, fn, pyJson, pyBin);
            pkpy::Tuple& tup = pkpy::CAST(pkpy::Tuple&, tupleRes);
            output = HostPayload {};
            output.metaJson = pkpy::CAST(pkpy::Str&, tup[0]).str();
            if (tup[1] != vm->None) {
                pkpy::Bytes& b = pkpy::CAST(pkpy::Bytes&, tup[1]);
                if (static_cast<size_t>(b.size()) > MAX_PLUGIN_BINARY_BYTES) {
                    errorOut = "Python binary return exceeds 32 MiB limit";
                    t_activePyGuest = nullptr;
                    return false;
                }
                output.hasBytes = true;
                if (b.size() > 0) {
                    output.bytes.assign(b.data(), b.data() + b.size());
                }
            }
            t_activePyGuest = nullptr;
            return true;
        } catch (const PyHardAbort& ab) {
            ResetVmStacks();
            timedOut = ab.timedOut;
            cancelled = ab.cancelled;
            errorOut = ab.cancelled ? "plugin execution cancelled"
                : (ab.outOfMemory ? "Python plugin exceeded memory limit" : "plugin CPU budget exceeded");
        } catch (const pkpy::Exception& e) {
            ResetVmStacks();
            errorOut = e.summary().str();
        } catch (const std::exception& e) {
            ResetVmStacks();
            errorOut = e.what();
        }
        t_activePyGuest = nullptr;
        return false;
    }

    void notifyInterrupt() override
    {
        interrupted_.store(true);
    }

    void clearInterrupt() override
    {
        interrupted_.store(false);
    }

    void collectGarbage() override
    {
        std::lock_guard<std::mutex> lock(g_pyVmMutex);
        if (vm_) vm_->heap.collect();
    }

    size_t memoryUsageBytes() const override
    {
        std::lock_guard<std::mutex> lock(g_pyVmMutex);
        return EstimateHeapBytesUnlocked();
    }

private:
    size_t EstimateHeapBytesUnlocked() const
    {
        size_t total = 0;
        if (vm_) {
            // Approximate managed object overhead (~96 bytes per live/nursery PyObject + interned frames)
            total += (vm_->heap.gen.size() + vm_->heap._no_gc.size()) * 96;
        }
        if (wasmEngine_) {
            total += wasmEngine_->memoryUsageBytes();
        }
        return total;
    }

    void ResetVmStacks()
    {
        if (!vm_) return;
        vm_->callstack.clear();
        vm_->s_data.clear();
        vm_->heap._gc_lock_counter = 0;
    }

    static void OnStep(pkpy::VM* /*vm*/, pkpy::Frame* /*frame*/, pkpy::Bytecode /*bc*/)
    {
        PocketPyGuestEngine* self = t_activePyGuest;
        if (!self) return;
        if ((++self->stepCount_ & 0x3FF) != 0) return;

        if (self->interrupted_.load()) {
            throw PyHardAbort { false, true, false };
        }
        if (Clock::now() >= self->deadline_) {
            throw PyHardAbort { true, false, false };
        }
        if (self->EstimateHeapBytesUnlocked() > self->memoryLimitBytes_) {
            throw PyHardAbort { false, false, true };
        }
    }

    static unsigned char* OnImport(const char* name, int* outSize)
    {
        PocketPyGuestEngine* self = t_activePyGuest;
        if (!self || !name || !outSize) return nullptr;
        std::string rel(name);
        for (char& ch : rel) {
            if (ch == '\\') ch = '/';
        }
        std::string content;
        std::string err;
        if (!ReadPluginTextFile(self->pluginRoot_, rel, content, err)) {
            return nullptr;
        }
        auto* buf = static_cast<unsigned char*>(std::malloc(content.size() ? content.size() : 1));
        if (!buf) return nullptr;
        if (!content.empty()) {
            std::memcpy(buf, content.data(), content.size());
        }
        *outSize = static_cast<int>(content.size());
        return buf;
    }

    static void OnStdout(const char* buf, int size)
    {
        PocketPyGuestEngine* self = t_activePyGuest;
        if (!self || size <= 0) return;
        std::string msg(buf, static_cast<size_t>(size));
        while (!msg.empty() && (msg.back() == '\n' || msg.back() == '\r')) msg.pop_back();
        if (msg.empty()) return;
        self->ForwardPrint("info", msg);
    }

    static void OnStderr(const char* buf, int size)
    {
        PocketPyGuestEngine* self = t_activePyGuest;
        if (!self || size <= 0) return;
        std::string msg(buf, static_cast<size_t>(size));
        while (!msg.empty() && (msg.back() == '\n' || msg.back() == '\r')) msg.pop_back();
        if (msg.empty()) return;
        self->ForwardPrint("error", msg);
    }

    void ForwardPrint(const char* level, const std::string& text)
    {
        std::string escaped;
        escaped.reserve(text.size() + 16);
        for (unsigned char c : text) {
            if (c == '\\') escaped += "\\\\";
            else if (c == '"') escaped += "\\\"";
            else if (c == '\n') escaped += "\\n";
            else if (c == '\r') escaped += "\\r";
            else if (c == '\t') escaped += "\\t";
            else if (c >= 0x20) escaped.push_back(static_cast<char>(c));
        }
        HostPayload req;
        req.metaJson = std::string("{\"level\":\"") + level + "\",\"message\":\"" + escaped + "\"}";
        HostPayload resp;
        std::string err;
        const auto waitStart = Clock::now();
        t_activePyGuest = nullptr;
        g_pyVmMutex.unlock();
        invoker_("log.write", req, resp, err);
        g_pyVmMutex.lock();
        t_activePyGuest = this;
        deadline_ += (Clock::now() - waitStart);
    }

    static pkpy::PyVar NativeHostCall(pkpy::VM* vm, pkpy::ArgsView args)
    {
        PocketPyGuestEngine* self = t_activePyGuest;
        if (!self) vm->RuntimeError("inactive Python plugin session");

        std::string method = pkpy::CAST(pkpy::Str&, args[0]).str();
        HostPayload req;
        req.metaJson = pkpy::CAST(pkpy::Str&, args[1]).str();
        if (args[2] != vm->None) {
            pkpy::Bytes& b = pkpy::CAST(pkpy::Bytes&, args[2]);
            if (static_cast<size_t>(b.size()) > MAX_PLUGIN_BINARY_BYTES) {
                vm->ValueError("binary payload exceeds 32 MiB limit");
            }
            req.hasBytes = true;
            if (b.size() > 0) {
                req.bytes.assign(b.data(), b.data() + b.size());
            }
        }

        HostPayload resp;
        std::string hostErr;
        const auto waitStart = Clock::now();
        // Release g_pyVmMutex while waiting for async ArkTS host work (network, DB, UI)
        t_activePyGuest = nullptr;
        g_pyVmMutex.unlock();
        const bool ok = self->invoker_(method, req, resp, hostErr);
        g_pyVmMutex.lock();
        t_activePyGuest = self;
        self->deadline_ += (Clock::now() - waitStart);

        if (self->interrupted_.load()) {
            throw PyHardAbort { false, true, false };
        }
        if (!ok) {
            vm->RuntimeError(hostErr.empty() ? ("host call failed: " + method) : hostErr);
        }

        pkpy::PyVar pyMeta = pkpy::VAR(pkpy::Str(resp.metaJson));
        pkpy::PyVar pyBytes = vm->None;
        if (resp.hasBytes) {
            auto* copy = new unsigned char[resp.bytes.size() ? resp.bytes.size() : 1];
            if (!resp.bytes.empty()) {
                std::memcpy(copy, resp.bytes.data(), resp.bytes.size());
            }
            pyBytes = pkpy::VAR(pkpy::Bytes(copy, static_cast<int>(resp.bytes.size())));
        }
        return pkpy::VAR(pkpy::Tuple(pyMeta, pyBytes));
    }

    std::string pluginRoot_;
    size_t memoryLimitBytes_ = 64 * 1024 * 1024;
    HostInvoker invoker_;
    pkpy::VM* vm_ = nullptr;
    std::shared_ptr<WasmEngine> wasmEngine_;
    std::unique_ptr<PyWasmState> wasmState_;
    uint64_t stepCount_ = 0;
    std::atomic<bool> interrupted_ { false };
    Clock::time_point deadline_ {};
};

} // namespace

std::unique_ptr<GuestEngine> CreatePocketPyGuest()
{
    return std::make_unique<PocketPyGuestEngine>();
}

} // namespace qyplugin
