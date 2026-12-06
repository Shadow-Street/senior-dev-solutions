/**
 * A deliberately tiny, safe Markdown subset for forum text.
 *
 * Supported: **bold**, *italic* / _italic_, `code`, [text](https://url),
 * bare http(s) URLs, "- " / "1. " lists, "> " quotes, paragraphs and line
 * breaks. Output is a plain data tree (never an HTML string); the React
 * renderer builds elements from it, so raw HTML in the source is shown as
 * literal text and no URL scheme other than http/https can become a link.
 */

const MAX_INLINE_DEPTH = 3;

/** Returns a normalised http(s) URL or null. */
export function safeHref(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

const INLINE_RULES = [
  { type: 'code', re: /`([^`\n]+)`/ },
  { type: 'link', re: /\[([^\]\n]+)\]\(([^)\s]+)\)/ },
  { type: 'bold', re: /\*\*([^\n]+?)\*\*/ },
  { type: 'italic', re: /(?<![*\w])\*(?![\s*])([^*\n]+?)\*(?!\*)/ },
  { type: 'italic', re: /(?<![_\w])_(?![\s_])([^_\n]+?)_(?![_\w])/ },
  { type: 'url', re: /https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/ },
];

export function parseInline(text, depth = 0) {
  const nodes = [];
  let rest = String(text ?? '');
  const pushText = (v) => {
    if (!v) return;
    const last = nodes[nodes.length - 1];
    if (last && last.type === 'text') last.value += v;
    else nodes.push({ type: 'text', value: v });
  };
  while (rest) {
    let best = null;
    for (const rule of INLINE_RULES) {
      if (depth >= MAX_INLINE_DEPTH && rule.type !== 'code' && rule.type !== 'link' && rule.type !== 'url') continue;
      const m = rule.re.exec(rest);
      if (m && (!best || m.index < best.m.index)) best = { rule, m };
    }
    if (!best) { pushText(rest); break; }
    const { rule, m } = best;
    pushText(rest.slice(0, m.index));
    if (rule.type === 'code') nodes.push({ type: 'code', value: m[1] });
    else if (rule.type === 'link') {
      const href = safeHref(m[2]);
      if (href) nodes.push({ type: 'link', href, children: parseInline(m[1], depth + 1) });
      else pushText(m[0]);
    } else if (rule.type === 'url') {
      const href = safeHref(m[0]);
      if (href) nodes.push({ type: 'link', href, children: [{ type: 'text', value: m[0] }] });
      else pushText(m[0]);
    } else {
      nodes.push({ type: rule.type, children: parseInline(m[1], depth + 1) });
    }
    rest = rest.slice(m.index + m[0].length);
  }
  return nodes;
}

const BULLET = /^\s*[-*]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;

export function parseMarkdown(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let para = [];
  const flush = () => {
    if (para.length) blocks.push({ type: 'paragraph', lines: para.map((l) => parseInline(l)) });
    para = [];
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim()) { flush(); continue; }
    const list = BULLET.test(line) ? { ordered: false, re: BULLET } : NUMBERED.test(line) ? { ordered: true, re: NUMBERED } : null;
    if (list) {
      flush();
      const items = [];
      while (i < lines.length && list.re.test(lines[i])) {
        items.push(parseInline(list.re.exec(lines[i])[1]));
        i += 1;
      }
      i -= 1;
      blocks.push({ type: 'list', ordered: list.ordered, items });
      continue;
    }
    if (QUOTE.test(line)) {
      flush();
      const quoted = [];
      while (i < lines.length && QUOTE.test(lines[i])) {
        quoted.push(parseInline(QUOTE.exec(lines[i])[1]));
        i += 1;
      }
      i -= 1;
      blocks.push({ type: 'quote', lines: quoted });
      continue;
    }
    para.push(line);
  }
  flush();
  return blocks;
}
