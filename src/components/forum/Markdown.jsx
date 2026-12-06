import { useMemo } from 'react';
import PropTypes from 'prop-types';
import { parseMarkdown } from '@/lib/forumMarkdown';

const Inline = ({ nodes }) =>
  nodes.map((n, i) => {
    switch (n.type) {
      case 'bold': return <strong key={i}><Inline nodes={n.children} /></strong>;
      case 'italic': return <em key={i}><Inline nodes={n.children} /></em>;
      case 'code': return <code key={i} className="rounded bg-surface-2 px-1 py-0.5 font-mono text-[0.85em]">{n.value}</code>;
      case 'link':
        return (
          <a key={i} href={n.href} target="_blank" rel="noopener noreferrer nofollow ugc"
            className="break-words text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Inline nodes={n.children} />
          </a>
        );
      default: return <span key={i}>{n.value}</span>;
    }
  });
Inline.propTypes = { nodes: PropTypes.array.isRequired };

const Lines = ({ lines }) =>
  lines.map((nodes, i) => (
    <span key={i}>{i > 0 && <br />}<Inline nodes={nodes} /></span>
  ));
Lines.propTypes = { lines: PropTypes.array.isRequired };

/** Renders the safe Markdown subset as React elements (no HTML injection). */
export default function Markdown({ text, className = '' }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return (
    <div className={`space-y-3 break-words text-sm leading-relaxed text-foreground ${className}`}>
      {blocks.map((b, i) => {
        if (b.type === 'list') {
          const Tag = b.ordered ? 'ol' : 'ul';
          return (
            <Tag key={i} className={`${b.ordered ? 'list-decimal' : 'list-disc'} space-y-1 pl-5`}>
              {b.items.map((nodes, j) => <li key={j}><Inline nodes={nodes} /></li>)}
            </Tag>
          );
        }
        if (b.type === 'quote') {
          return <blockquote key={i} className="border-l-4 border-primary/40 pl-3 text-muted-foreground"><Lines lines={b.lines} /></blockquote>;
        }
        return <p key={i}><Lines lines={b.lines} /></p>;
      })}
    </div>
  );
}
Markdown.propTypes = { text: PropTypes.string, className: PropTypes.string };
