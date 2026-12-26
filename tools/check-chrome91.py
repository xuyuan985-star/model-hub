# -*- coding: utf-8 -*-
"""Chrome 91 (Android WebView / Lingda WebView) static compatibility gate.

Usage:
    python -X utf8 tools/check-chrome91.py

Checks:
  1. All web/css/*.css (comments stripped): forbid :is( / :where( / :has( / color-mix( / oklch(
     (case-insensitive) and native CSS selector nesting (Chrome 120+ only).
  2. All non-vendor web/**/*.js (comments, string and regex interiors stripped):
       - Object.hasOwn(...) calls   (typeof Object.hasOwn feature detection is allowed)
       - .at(...) calls             (comment/string mentions such as .at() are not code calls)
  3. Strict ES5 file list (web/js/layer-stack.js, web/js/select-upgrade.js,
     web/js/theme-bridge.js): var/function style only -- no =>, let, const, class,
     template literals, or .at( outside comments and string literals.

Exit code 0 and prints PASS on success; exit code 1 and lists violations on failure.
"""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
WEB = ROOT / 'web'
CSS_DIR = WEB / 'css'

ES5_FILES = [
    WEB / 'js' / 'layer-stack.js',
    WEB / 'js' / 'select-upgrade.js',
    WEB / 'js' / 'theme-bridge.js',
]

CSS_FORBIDDEN = [
    (re.compile(r':is\s*\(', re.I), ':is()'),
    (re.compile(r':where\s*\(', re.I), ':where()'),
    (re.compile(r':has\s*\(', re.I), ':has()'),
    (re.compile(r'color-mix\s*\(', re.I), 'color-mix()'),
    (re.compile(r'oklch\s*\(', re.I), 'oklch()'),
]


def line_of(text, pos):
    return text.count('\n', 0, pos) + 1


def blank_js_comments(src):
    """Replace // and /* */ comments with spaces (keeping newlines).

    String literals, template literals, and regex literals are kept verbatim so
    URLs or regex patterns containing // are never mistaken for comments.
    """
    n = len(src)
    out = list(src)
    i = 0
    prev_ch = ''
    prev_word = ''
    regex_ok_before = set('(,=:[!&|?{};+-*%<>~^')
    regex_words = {
        'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void',
        'throw', 'case', 'do', 'else', 'yield', 'await',
    }
    while i < n:
        c = src[i]
        nxt = src[i + 1] if i + 1 < n else ''
        if c in ("'", '"'):
            q = c
            out[i] = q
            i += 1
            while i < n:
                ch = src[i]
                if ch == '\\':
                    i += 2
                    continue
                i += 1
                if ch == q:
                    break
            prev_ch = q
            prev_word = ''
            continue
        if c == '`':
            i += 1
            while i < n:
                ch = src[i]
                if ch == '\\':
                    i += 2
                    continue
                i += 1
                if ch == '`':
                    break
            prev_ch = '`'
            prev_word = ''
            continue
        if c == '/' and nxt == '/':
            j = i
            while j < n and src[j] != '\n':
                out[j] = ' '
                j += 1
            i = j
            prev_ch = ' '
            prev_word = ''
            continue
        if c == '/' and nxt == '*':
            j = i
            while j < n and not (src[j] == '*' and j + 1 < n and src[j + 1] == '/'):
                if src[j] != '\n' and src[j] != '\r':
                    out[j] = ' '
                j += 1
            if j < n:
                out[j] = ' '
                if j + 1 < n:
                    out[j + 1] = ' '
            i = j + 2
            prev_ch = ' '
            prev_word = ''
            continue
        if c == '/' and (prev_ch == '' or prev_ch in regex_ok_before or prev_word in regex_words):
            i += 1
            in_class = False
            while i < n and src[i] != '\n':
                ch = src[i]
                if ch == '\\':
                    i += 2
                    continue
                if ch == '[':
                    in_class = True
                elif ch == ']':
                    in_class = False
                elif ch == '/' and not in_class:
                    i += 1
                    break
                i += 1
            while i < n and src[i].isalpha():
                i += 1
            prev_ch = '/'
            prev_word = ''
            continue
        if not c.isspace():
            prev_ch = c
            if c.isalnum() or c in ('_', '$'):
                if not (prev_word and (prev_word[-1].isalnum() or prev_word[-1] in ('_', '$'))):
                    prev_word = c
                else:
                    prev_word += c
            else:
                prev_word = ''
        i += 1
    return ''.join(out)


def blank_strings_in_code(code):
    """Blank string and regex literal interiors (preserving quotes/newlines).

    Template literal delimiters (`) are kept so callers can detect templates, while
    any backticks inside normal quoted strings are blanked.
    """
    n = len(code)
    out = list(code)
    i = 0
    prev_ch = ''
    prev_word = ''
    regex_ok_before = set('(,=:[!&|?{};+-*%<>~^')
    regex_words = {
        'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void',
        'throw', 'case', 'do', 'else', 'yield', 'await',
    }
    while i < n:
        c = code[i]
        if c in ("'", '"', '`'):
            q = c
            prev_ch = q
            prev_word = ''
            i += 1
            while i < n:
                ch = code[i]
                if ch == '\\':
                    if code[i + 1:i + 2] not in ('\n', '\r'):
                        out[i + 1] = ' '
                    out[i] = ' '
                    i += 2
                    continue
                if ch == q:
                    i += 1
                    break
                if ch not in ('\n', '\r'):
                    out[i] = ' '
                i += 1
            continue
        if c == '/' and (prev_ch == '' or prev_ch in regex_ok_before or prev_word in regex_words):
            i += 1
            in_class = False
            closed = False
            while i < n and code[i] != '\n':
                ch = code[i]
                if ch == '\\':
                    out[i] = ' '
                    if code[i + 1:i + 2] not in ('\n', '\r'):
                        out[i + 1] = ' '
                    i += 2
                    continue
                if ch == '[':
                    in_class = True
                elif ch == ']':
                    in_class = False
                elif ch == '/' and not in_class:
                    closed = True
                    i += 1
                    break
                if ch not in ('\n', '\r'):
                    out[i] = ' '
                i += 1
            if closed:
                while i < n and code[i].isalpha():
                    i += 1
            prev_ch = '/'
            prev_word = ''
            continue
        if not c.isspace():
            prev_ch = c
            if c.isalnum() or c in ('_', '$'):
                if not (prev_word and (prev_word[-1].isalnum() or prev_word[-1] in ('_', '$'))):
                    prev_word = c
                else:
                    prev_word += c
            else:
                prev_word = ''
        i += 1
    return ''.join(out)


def strip_css_comments_and_strings(src):
    src = re.sub(r'/\*.*?\*/', lambda m: ''.join('\n' if ch == '\n' else ' ' for ch in m.group(0)), src, flags=re.S)
    out = list(src)
    i = 0
    n = len(out)
    while i < n:
        c = src[i]
        if c in ('"', "'"):
            q = c
            i += 1
            while i < n:
                ch = src[i]
                if ch == '\\':
                    out[i] = ' '
                    if i + 1 < n and src[i + 1] not in ('\n', '\r'):
                        out[i + 1] = ' '
                    i += 2
                    continue
                if ch == q:
                    i += 1
                    break
                if ch not in ('\n', '\r'):
                    out[i] = ' '
                i += 1
            continue
        i += 1
    text = ''.join(out)
    text = re.sub(r'url\([^)]*\)', lambda m: 'url(' + ' ' * max(0, len(m.group(0)) - 5) + ')', text, flags=re.I)
    return text


def check_css_nesting(clean_src, rel_path):
    """Token brace parser that distinguishes declarations (prop: value) from nested rules."""
    problems = []
    # stack entries: ('root'|'group'|'keyframes'|'style'|'value', selector_label, block_start_pos)
    stack = [('root', ':root', 0)]
    n = len(clean_src)
    seg_start = 0
    i = 0
    while i < n:
        ch = clean_src[i]
        top_kind = stack[-1][0]
        if ch == '{':
            chunk = clean_src[seg_start:i].strip()
            chunk_pos = seg_start
            while chunk_pos < i and clean_src[chunk_pos].isspace():
                chunk_pos += 1
            if top_kind in ('root', 'group'):
                low = chunk.lower()
                if low.startswith('@'):
                    if low.startswith('@keyframes'):
                        ctx = 'keyframes'
                    elif low.startswith('@font-face') or low.startswith('@page') or low.startswith('@property'):
                        ctx = 'style'
                    else:
                        ctx = 'group'
                else:
                    ctx = 'style'
                stack.append((ctx, chunk[:80] or '<empty>', chunk_pos))
            elif top_kind == 'keyframes':
                stack.append(('style', '@keyframes ' + (chunk[:40] or '<frame>'), chunk_pos))
            elif top_kind == 'style':
                # Inside a normal style rule, '{' must belong to a property value
                # (e.g. custom property --x: { ... }); anything else is CSS nesting.
                is_decl = False
                if ':' in chunk and not chunk.startswith('@'):
                    prop_part = chunk.split(':', 1)[0].strip()
                    if re.match(r'^--?[a-zA-Z_\u0080-\uffff][\w\u0080-\uffff-]*$', prop_part) or re.match(r'^--', prop_part):
                        is_decl = True
                if chunk.startswith('--') and ':' in chunk:
                    is_decl = True
                if is_decl:
                    stack.append(('value', chunk[:40], chunk_pos))
                else:
                    line = line_of(clean_src, chunk_pos)
                    problems.append((rel_path, line, 'CSS nesting inside rule %s: %s' % (stack[-1][1], chunk[:80] or '<nested block>')))
                    stack.append(('value', chunk[:40], chunk_pos))
            else:
                stack.append(('value', '<value>', chunk_pos))
            seg_start = i + 1
        elif ch == '}':
            if len(stack) > 1:
                stack.pop()
            seg_start = i + 1
        elif ch == ';':
            seg_start = i + 1
        i += 1
    return problems


def main():
    failures = []

    # ---- 1. CSS ----
    css_files = sorted(CSS_DIR.glob('*.css'))
    if not css_files:
        failures.append(('web/css', 0, 'no CSS files found'))
    for f in css_files:
        raw = f.read_text(encoding='utf-8')
        rel = str(f.relative_to(ROOT)).replace('\\', '/')
        clean = strip_css_comments_and_strings(raw)
        for rx, label in CSS_FORBIDDEN:
            for m in rx.finditer(clean):
                failures.append((rel, line_of(clean, m.start()), 'forbidden %s selector/function for Chrome 91' % label))
        failures.extend(check_css_nesting(clean, rel))

    # ---- 2. All non-vendor JS under web/ ----
    js_files = [
        p for p in sorted(WEB.rglob('*.js'))
        if 'vendor' not in p.relative_to(WEB).parts
    ]
    rx_obj_hasown = re.compile(r'Object\s*\.\s*hasOwn\s*\(')
    rx_dot_at = re.compile(r'\.at\s*\(')
    for f in js_files:
        raw = f.read_text(encoding='utf-8')
        rel = str(f.relative_to(ROOT)).replace('\\', '/')
        code = blank_js_comments(raw)
        stripped = blank_strings_in_code(code)
        for m in rx_obj_hasown.finditer(stripped):
            failures.append((rel, line_of(stripped, m.start()), 'Object.hasOwn() call requires Chrome 93+'))
        for m in rx_dot_at.finditer(stripped):
            failures.append((rel, line_of(stripped, m.start()), '.at() call requires Chrome 92+'))

    # ---- 3. Strict ES5 list ----
    rx_let_const = re.compile(r'\b(?:let|const)\b')
    rx_class_kw = re.compile(r'\bclass\b')
    for f in ES5_FILES:
        if not f.is_file():
            failures.append((str(f.relative_to(ROOT)), 0, 'missing ES5 file'))
            continue
        rel = str(f.relative_to(ROOT)).replace('\\', '/')
        code = blank_js_comments(f.read_text(encoding='utf-8'))
        stripped = blank_strings_in_code(code)
        for m in rx_let_const.finditer(stripped):
            failures.append((rel, line_of(stripped, m.start()), 'let/const in strict ES5 file (use var)'))
        for m in rx_class_kw.finditer(stripped):
            failures.append((rel, line_of(stripped, m.start()), 'class keyword in strict ES5 file'))
        for m in re.finditer(r'=>', stripped):
            failures.append((rel, line_of(stripped, m.start()), 'arrow function => in strict ES5 file'))
        for m in re.finditer(r'`', code):
            failures.append((rel, line_of(code, m.start()), 'template literal in strict ES5 file'))

    print('Checked CSS files: %d' % len(css_files))
    print('Checked non-vendor JS files (.at / Object.hasOwn): %d' % len(js_files))
    print('Strict ES5 files: %s' % ', '.join(str(f.relative_to(ROOT)).replace('\\', '/') for f in ES5_FILES))
    if failures:
        print('FAIL check-chrome91 (%d violations):' % len(failures))
        for path, ln, msg in failures[:200]:
            print('  %s:%s  %s' % (path, ln, msg))
        sys.exit(1)
    print('PASS tools/check-chrome91.py')


if __name__ == '__main__':
    main()
