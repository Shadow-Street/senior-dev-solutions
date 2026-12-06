import { render, screen } from '@testing-library/react'
import Markdown from '@/components/forum/Markdown'
import { parseInline, parseMarkdown, safeHref } from '../forumMarkdown'

describe('forum markdown', () => {
  test('safeHref allows only http(s)', () => {
    expect(safeHref('https://example.com/a')).toBe('https://example.com/a')
    expect(safeHref('javascript:alert(1)')).toBeNull()
    expect(safeHref('data:text/html,<script>1</script>')).toBeNull()
    expect(safeHref('//evil.com')).toBeNull()
    expect(safeHref(' JaVaScRiPt:alert(1)')).toBeNull()
  })

  test('parses bold, italic, code and links', () => {
    const nodes = parseInline('**b** and *i* and `c` and [t](https://x.io)')
    expect(nodes.map((n) => n.type)).toEqual(['bold', 'text', 'italic', 'text', 'code', 'text', 'link'])
  })

  test('parses lists and quotes into blocks', () => {
    const blocks = parseMarkdown('- one\n- two\n\n> quoted\n\n1. a\n2. b\n\nplain')
    expect(blocks.map((b) => b.type)).toEqual(['list', 'quote', 'list', 'paragraph'])
    expect(blocks[2].ordered).toBe(true)
  })

  test('renders formatting as elements', () => {
    const { container } = render(<Markdown text={'**bold** *it* [site](https://example.com)\n\n- a\n- b\n\n> q'} />)
    expect(container.querySelector('strong')).toHaveTextContent('bold')
    expect(container.querySelector('em')).toHaveTextContent('it')
    expect(container.querySelectorAll('li')).toHaveLength(2)
    expect(container.querySelector('blockquote')).toHaveTextContent('q')
    const a = screen.getByRole('link', { name: 'site' })
    expect(a).toHaveAttribute('href', 'https://example.com/')
    expect(a.getAttribute('rel')).toMatch(/noopener/)
  })

  test('never injects raw HTML: tags are shown as text', () => {
    const evil = '<script>window.__pwned = 1</script><img src=x onerror="window.__pwned=1"><b onclick="x()">hi</b>'
    const { container } = render(<Markdown text={evil} />)
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('b')).toBeNull()
    expect(container.textContent).toContain('<script>')
    expect(window.__pwned).toBeUndefined()
  })

  test('javascript: and data: links do not become anchors', () => {
    const { container } = render(<Markdown text={'[click](javascript:alert(1)) [d](data:text/html;base64,AAA) [ok](https://ok.dev)'} />)
    const hrefs = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(hrefs).toEqual(['https://ok.dev/'])
    // The unsafe source stays inert text; no attribute carries the scheme.
    expect(container.querySelector('[href^="javascript" i], [src], [onclick]')).toBeNull()
    expect(container.textContent).toContain('[click](javascript:alert(1))')
  })

  test('auto-links bare URLs but not other schemes', () => {
    const { container } = render(<Markdown text="see https://example.com/page. and ftp://files.example.com" />)
    expect([...container.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['https://example.com/page'])
  })
})
