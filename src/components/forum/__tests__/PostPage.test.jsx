import { configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { vi } from 'vitest'
import { forumQueryClient } from '../useForumData'
import { author, makeComment, makePost, resetForumApi } from './forumTestUtils'

vi.mock('@/lib/forumApi', async (orig) => {
  const { createApiMock } = await import('./forumTestUtils')
  return { ...(await orig()), forumApi: createApiMock() }
})
const { forumApi: api } = await import('@/lib/forumApi')

const auth = vi.hoisted(() => ({ user: null, loading: false }))
vi.mock('@/components/context/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/pages/Layout', () => ({ default: ({ children }) => <div data-testid="member-shell">{children}</div> }))
vi.mock('@/components/hooks/usePlatformSettings', () => ({ usePlatformSettings: () => ({ settings: {} }) }))
vi.mock('@/components/home/HomeSections', () => ({ renderHomeFooter: () => <footer /> }))

// Pages load through React.lazy; the first import can be slow on a busy machine.
configure({ asyncUtilTimeout: 5000 })
const ForumApp = (await import('@/pages/forum/ForumApp')).default
const renderPost = () =>
  render(
    <MemoryRouter initialEntries={['/forum/post/nifty-view']}>
      <Routes><Route path="/forum/*" element={<ForumApp />} /></Routes>
    </MemoryRouter>
  )

const POST = { ...makePost({ viewer: { vote: 0, saved: false, is_author: false, can_moderate: false } }), body: 'Body **bold**', links: ['https://example.com/report', 'javascript:alert(1)'], attachments: [], seo: {} }
const me = { id: 'u1', display_name: 'Me' }

beforeEach(() => {
  forumQueryClient.clear()
  resetForumApi(api)
  auth.user = me
  api.post.mockResolvedValue(POST)
})

describe('post page', () => {
  test('renders post, safe reference links, markdown body and the discussion count', async () => {
    api.comments.mockResolvedValue({ items: [makeComment()], next_cursor: null })
    renderPost()
    expect(await screen.findByRole('heading', { level: 1, name: 'Nifty outlook' })).toBeInTheDocument()
    expect(screen.getByText('bold').closest('strong')).not.toBeNull()
    expect(screen.getByRole('link', { name: 'https://example.com/report' })).toBeInTheDocument()
    expect(screen.queryByText(/javascript:/)).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Discussion · 3' })).toBeInTheDocument()
    expect(await screen.findByText('First comment')).toBeInTheDocument()
    expect(document.title).toBe('Nifty outlook | Protocall Social Forum')
  })

  test('shows loading and 404 states', async () => {
    api.post.mockRejectedValue({ response: { status: 404, data: { error: 'Post not found' } } })
    renderPost()
    expect(screen.getByRole('status', { name: 'Loading post' })).toBeInTheDocument()
    expect(await screen.findByText('Post not found')).toBeInTheDocument()
  })

  test('comments empty state', async () => {
    renderPost()
    expect(await screen.findByText('No comments yet')).toBeInTheDocument()
  })

  test('posting a comment sends the body and appears at the top, bumping the count', async () => {
    api.comments.mockResolvedValue({ items: [makeComment()], next_cursor: null })
    api.createComment.mockResolvedValue(makeComment({ id: 'k2', body: 'My new comment', author: author({ id: 'u1', handle: 'me', display_name: 'Me' }), viewer: { liked: false, is_author: true, can_moderate: false } }))
    renderPost()
    await screen.findByText('First comment')
    fireEvent.change(screen.getByRole('textbox', { name: 'Add a comment' }), { target: { value: 'My new comment' } })
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
    await waitFor(() => expect(api.createComment).toHaveBeenCalledWith('p1', 'My new comment', undefined))
    expect(await screen.findByText('My new comment')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Discussion · 4' })).toBeInTheDocument()
  })

  test('an empty comment is rejected with a field message and no request', async () => {
    renderPost()
    await screen.findByText('No comments yet')
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
    expect(await screen.findByText('Write something before posting.')).toBeInTheDocument()
    expect(api.createComment).not.toHaveBeenCalled()
  })

  test('reply nests under its parent', async () => {
    api.comments.mockResolvedValue({ items: [makeComment()], next_cursor: null })
    api.createComment.mockResolvedValue(makeComment({ id: 'k3', parent_id: 'k1', depth: 1, body: 'A reply' }))
    renderPost()
    await screen.findByText('First comment')
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Write a reply' }), { target: { value: 'A reply' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Reply' }).find((b) => b.type === 'submit'))
    await waitFor(() => expect(api.createComment).toHaveBeenCalledWith('p1', 'A reply', 'k1'))
    const replies = await screen.findByRole('list', { name: 'Replies' })
    expect(within(replies).getByText('A reply')).toBeInTheDocument()
  })

  test('author can edit their comment', async () => {
    api.comments.mockResolvedValue({ items: [makeComment({ viewer: { liked: false, is_author: true, can_moderate: false } })], next_cursor: null })
    api.updateComment.mockResolvedValue({ body: 'Edited text', edited_at: '2026-11-21T00:00:00Z' })
    renderPost()
    await screen.findByText('First comment')
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    const box = screen.getByRole('textbox', { name: 'Edit your comment' })
    expect(box).toHaveValue('First comment')
    fireEvent.change(box, { target: { value: 'Edited text' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(api.updateComment).toHaveBeenCalledWith('k1', 'Edited text'))
    expect(await screen.findByText('Edited text')).toBeInTheDocument()
    expect(screen.getByText(/\(edited\)/)).toBeInTheDocument()
  })

  test('author can delete (after confirming): shows [deleted] and keeps replies', async () => {
    api.comments.mockResolvedValue({
      items: [makeComment({ viewer: { liked: false, is_author: true, can_moderate: false }, children: [makeComment({ id: 'k9', parent_id: 'k1', depth: 1, body: 'Child stays' })] })],
      next_cursor: null,
    })
    api.deleteComment.mockResolvedValue({ ok: true })
    renderPost()
    await screen.findByText('First comment')
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0])
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(api.deleteComment).toHaveBeenCalledWith('k1'))
    expect(await screen.findByText('This comment was removed.')).toBeInTheDocument()
    expect(screen.getByText('Child stays')).toBeInTheDocument()
    expect(screen.queryByText('First comment')).not.toBeInTheDocument()
  })

  test('like is optimistic with aria-pressed and rolls back on error', async () => {
    api.comments.mockResolvedValue({ items: [makeComment()], next_cursor: null })
    api.likeComment.mockRejectedValue({ response: { status: 500, data: {} } })
    renderPost()
    await screen.findByText('First comment')
    fireEvent.click(screen.getByRole('button', { name: 'Like comment, 1 like' }))
    await waitFor(() => expect(api.likeComment).toHaveBeenCalledWith('k1', true))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Like comment, 1 like' })).toHaveAttribute('aria-pressed', 'false'))
  })

  test('collapse hides the thread; load more replies fetches the next page', async () => {
    api.comments.mockResolvedValue({
      items: [makeComment({ children: [makeComment({ id: 'k5', parent_id: 'k1', depth: 1, body: 'Reply one' })], more_children: 2 })],
      next_cursor: null,
    })
    api.replies.mockResolvedValue({ items: [makeComment({ id: 'k6', parent_id: 'k1', depth: 1, body: 'Reply two' })], next_cursor: null })
    renderPost()
    await screen.findByText('Reply one')
    fireEvent.click(screen.getByRole('button', { name: /Load more replies/ }))
    expect(await screen.findByText('Reply two')).toBeInTheDocument()
    expect(api.replies).toHaveBeenCalledWith('k1', { cursor: undefined, sort: 'best' })
    fireEvent.click(screen.getByRole('button', { name: /Collapse thread/ }))
    expect(screen.queryByText('Reply one')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Expand thread/ })).toHaveAttribute('aria-expanded', 'false')
  })

  test('post author can pin a comment', async () => {
    api.post.mockResolvedValue({ ...POST, viewer: { ...POST.viewer, is_author: true } })
    api.comments.mockResolvedValue({ items: [makeComment({ is_pinned: false })], next_cursor: null })
    api.pinComment.mockResolvedValue({ ok: true })
    renderPost()
    await screen.findByText('First comment')
    fireEvent.click(screen.getByRole('button', { name: 'Pin' }))
    await waitFor(() => expect(api.pinComment).toHaveBeenCalledWith('k1'))
  })

  test('reporting a post sends the contract payload', async () => {
    api.comments.mockResolvedValue({ items: [], next_cursor: null })
    api.report.mockResolvedValue({ ok: true })
    renderPost()
    await screen.findByRole('heading', { level: 1, name: 'Nifty outlook' })
    fireEvent.click(screen.getAllByRole('button', { name: 'Report' })[0])
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send report' }))
    expect(await within(dialog).findByText('Choose a reason.')).toBeInTheDocument()
    fireEvent.click(within(dialog).getByLabelText('Pump and dump / manipulation'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send report' }))
    await waitFor(() => expect(api.report).toHaveBeenCalledWith({ targetType: 'forum_post', targetId: 'p1', reason: 'manipulation', note: undefined }))
  })

  test('locked posts show a notice instead of the composer', async () => {
    api.post.mockResolvedValue({ ...POST, is_locked: true })
    renderPost()
    expect(await screen.findByText('Comments are locked on this post.')).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Add a comment' })).not.toBeInTheDocument()
  })

  test('first page of replies repeating inline children is deduped by id', async () => {
    const one = makeComment({ id: 'k5', parent_id: 'k1', depth: 1, body: 'Reply one' })
    api.comments.mockResolvedValue({ items: [makeComment({ children: [one], more_children: 2 })], next_cursor: null })
    api.replies.mockResolvedValue({ items: [one, makeComment({ id: 'k6', parent_id: 'k1', depth: 1, body: 'Reply two' })], next_cursor: null })
    renderPost()
    await screen.findByText('Reply one')
    fireEvent.click(screen.getByRole('button', { name: /Load more replies/ }))
    await screen.findByText('Reply two')
    expect(screen.getAllByText('Reply one')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: /Load more replies/ })).not.toBeInTheDocument()
  })

  test('a CONTENT_BLOCKED refusal shows the server message inline in the composer', async () => {
    api.createComment.mockRejectedValue({ response: { status: 422, data: { code: 'CONTENT_BLOCKED', error: 'Links are not allowed in comments.' } } })
    renderPost()
    await screen.findByText('No comments yet')
    fireEvent.change(screen.getByRole('textbox', { name: 'Add a comment' }), { target: { value: 'buy now http://x.y' } })
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
    expect(await screen.findByText('Links are not allowed in comments.')).toBeInTheDocument()
  })

  test('the author of a pending post sees the awaiting-review banner', async () => {
    api.post.mockResolvedValue({ ...POST, status: 'pending', viewer: { ...POST.viewer, is_author: true } })
    renderPost()
    expect(await screen.findByText(/Your post is awaiting review/)).toBeInTheDocument()
  })
})
