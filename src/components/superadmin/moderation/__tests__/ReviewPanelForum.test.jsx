import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'

const api = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), decide: vi.fn(), bulk: vi.fn(), history: vi.fn(), report: vi.fn(), flagBlockedMessage: vi.fn() }))
vi.mock('@/lib/moderationApi', () => ({
  moderationApi: api,
  moderationErrorMessage: (e, fallback) => e?.response?.data?.error || fallback,
  isMigrationPending: () => false,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

const { default: ContentModeration } = await import('../../ContentModeration')

const AUTHOR = { id: 'u1', name: 'Asha Investor', email: 'asha@example.test', status: 'active', role: 'user' }
const forumReport = (over = {}) => ({
  id: 'f1', target_type: 'forum_post', target_id: 'p1', target_user_id: AUTHOR.id, source: 'user', reason: 'spam', note: null,
  severity: 'medium', status: 'pending', decision: null, content_snapshot: 'Buy XYZ now\n\n<script>alert(1)</script>',
  context: { slug: 'buy-xyz-now', url: '/forum/post/buy-xyz-now', community: { id: 'c1', slug: 'nifty', name: 'Nifty Talk' }, title: 'Buy XYZ now' },
  created_at: '2026-11-01T10:00:00.000Z', target_user: AUTHOR, reporter: { id: 'r', name: 'Reporter', email: 'r@example.test' }, ...over,
})
const detailOf = (report) => ({ report, target: { exists: true, removed: false }, author: { warnings: 0, sanctions: [], reports: [] }, actions: [] })
const counts = { total: 1, pending: 1, escalated: 0, resolved: 0, dismissed: 0, critical: 0, high: 0, medium: 1, low: 0 }

const open = async (report) => {
  api.list.mockResolvedValue({ items: [report], total: 1, page: 1, limit: 20, counts })
  api.get.mockResolvedValue(detailOf(report))
  render(<MemoryRouter><ContentModeration /></MemoryRouter>)
  await screen.findAllByText('Asha Investor', { selector: 'span' })
  fireEvent.click(screen.getAllByRole('button', { name: /review report/i })[0])
  await screen.findByTestId('report-snapshot')
}

describe('ReviewPanel with forum reports', () => {
  beforeEach(() => { Object.values(api).forEach((f) => f.mockReset()); api.history.mockResolvedValue({ items: [], total: 0 }) })

  it('links a forum post report to the post and shows the snapshot as text', async () => {
    await open(forumReport())
    const link = screen.getByRole('link', { name: /open the post in the forum/i })
    expect(link).toHaveAttribute('href', '/forum/post/buy-xyz-now')
    expect(screen.getByText('Community: Nifty Talk')).toBeInTheDocument()
    expect(screen.getByTestId('report-snapshot')).toHaveTextContent('<script>alert(1)</script>')
    expect(document.querySelector('[data-testid="report-snapshot"] script')).toBeNull()
  })

  it('falls back to the slug and refuses an off-site stored url', async () => {
    await open(forumReport({ context: { slug: 'abc-123', url: 'https://evil.example/x' } }))
    expect(screen.getByRole('link', { name: /open the post in the forum/i })).toHaveAttribute('href', '/forum/post/abc-123')
  })

  it('links a forum comment report to its anchor', async () => {
    await open(forumReport({ target_type: 'forum_comment', context: { slug: 'abc', url: '/forum/post/abc#comment-9' } }))
    expect(screen.getByRole('link', { name: /open the comment in the forum/i })).toHaveAttribute('href', '/forum/post/abc#comment-9')
  })

  it('offers Remove content for forum content and sends alsoRemove with a sanction', async () => {
    api.decide.mockResolvedValue({ id: 'f1', status: 'resolved', decision: 'removed' })
    await open(forumReport())
    expect(screen.getByRole('button', { name: /remove content/i })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /warn user/i }))
    fireEvent.change(screen.getByLabelText(/reason \(shown to the user\)/i), { target: { value: 'Promotional spam' } })
    fireEvent.click(screen.getByLabelText(/also remove the reported content/i))
    fireEvent.click(screen.getByRole('button', { name: /confirm: warn user/i }))
    await waitFor(() => expect(api.decide).toHaveBeenCalledWith('f1', expect.objectContaining({ action: 'warn', alsoRemove: true })))
  })

  it('removes forum content with a confirmation', async () => {
    api.decide.mockResolvedValue({ id: 'f1', status: 'resolved', decision: 'removed' })
    await open(forumReport())
    fireEvent.click(screen.getByRole('button', { name: /remove content/i }))
    fireEvent.change(screen.getByLabelText(/reason \(shown to the user\)/i), { target: { value: 'Spam' } })
    fireEvent.click(screen.getByRole('button', { name: /confirm: remove content/i }))
    const confirm = await screen.findByRole('alertdialog')
    fireEvent.click(within(confirm).getByRole('button', { name: /yes, continue/i }))
    await waitFor(() => expect(api.decide).toHaveBeenCalledWith('f1', expect.objectContaining({ action: 'remove_content', reason: 'Spam' })))
  })
})
