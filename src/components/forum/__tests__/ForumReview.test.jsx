import { configure, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { vi } from 'vitest'
import { forumKeys, forumQueryClient, useVotePost } from '../useForumData'
import { author, makeCommunity, makeComment, makePost, resetForumApi } from './forumTestUtils'

vi.mock('@/lib/forumApi', async (orig) => {
  const { createApiMock } = await import('./forumTestUtils')
  return { ...(await orig()), forumApi: createApiMock() }
})
const { forumApi: api } = await import('@/lib/forumApi')
const toastApi = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastApi }))

const auth = vi.hoisted(() => ({ user: { id: 'u1', display_name: 'Me' }, loading: false }))
vi.mock('@/components/context/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/pages/Layout', () => ({ default: ({ children }) => <div data-testid="member-shell">{children}</div> }))
vi.mock('@/components/hooks/usePlatformSettings', () => ({ usePlatformSettings: () => ({ settings: {} }) }))
vi.mock('@/components/home/HomeSections', () => ({ renderHomeFooter: () => <footer /> }))
vi.mock('@/components/stocks/StockSearch', () => ({ default: () => <div /> }))

configure({ asyncUtilTimeout: 5000 })
const ForumApp = (await import('@/pages/forum/ForumApp')).default

const tree = (path) => (
  <MemoryRouter initialEntries={[path]}>
    <Routes><Route path="/forum/*" element={<ForumApp />} /></Routes>
  </MemoryRouter>
)
const renderAt = (path) => render(tree(path))
const openMenu = (name) => fireEvent.keyDown(screen.getByRole('button', { name }), { key: 'Enter' })

beforeEach(() => {
  forumQueryClient.clear()
  resetForumApi(api)
  toastApi.error.mockReset()
  toastApi.success.mockReset()
  auth.user = { id: 'u1', display_name: 'Me' }
  Element.prototype.scrollIntoView = vi.fn()
})

describe('#1 moderator removal needs a reason', () => {
  test('post remove: reason is required (3-300) and sent to the API', async () => {
    api.feed.mockResolvedValue({ items: [makePost({ viewer: { vote: 0, saved: false, is_author: false, can_moderate: true } })], next_cursor: null })
    api.modPost.mockResolvedValue({ ok: true })
    renderAt('/forum')
    await screen.findByText('Nifty outlook')
    openMenu('More actions for Nifty outlook')
    fireEvent.click(await screen.findByRole('menuitem', { name: /Remove \(moderator\)/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    expect(await within(dialog).findByText(/at least 3 characters/)).toBeInTheDocument()
    expect(api.modPost).not.toHaveBeenCalled()
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: 'Pump and dump' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(api.modPost).toHaveBeenCalledWith('p1', 'remove', 'Pump and dump'))
  })

  test('moderators can pin and lock from the menu', async () => {
    api.feed.mockResolvedValue({ items: [makePost({ viewer: { vote: 0, saved: false, is_author: false, can_moderate: true } })], next_cursor: null })
    api.modPost.mockResolvedValue({ ok: true })
    renderAt('/forum')
    await screen.findByText('Nifty outlook')
    openMenu('More actions for Nifty outlook')
    fireEvent.click(await screen.findByRole('menuitem', { name: /Pin \(moderator\)/ }))
    await waitFor(() => expect(api.modPost).toHaveBeenCalledWith('p1', 'pin', undefined))
  })

  test('comment remove by a moderator sends a required reason through /mod/comments', async () => {
    api.post.mockResolvedValue({ ...makePost(), body: 'b', links: [], attachments: [], viewer: { vote: 0, saved: false, is_author: false, can_moderate: true } })
    api.comments.mockResolvedValue({ items: [makeComment({ viewer: { liked: false, is_author: false, can_moderate: true } })], next_cursor: null })
    api.modComment.mockResolvedValue({ ok: true })
    renderAt('/forum/post/nifty-view')
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: 'Off topic' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(api.modComment).toHaveBeenCalledWith('k1', 'remove', 'Off topic'))
    expect(await screen.findByText('This comment was removed.')).toBeInTheDocument()
  })
})

describe('community moderator tools', () => {
  const owner = makeCommunity({ viewer: { is_member: true, role: 'owner', is_banned: false } })
  beforeEach(() => {
    api.community.mockResolvedValue(owner)
    api.modQueue.mockResolvedValue({
      pending_posts: [{ ...makePost({ id: 'p7', slug: 'held', title: 'Held post' }), review_reason: 'Contains links' }],
      reports: [{ id: 'r1', target_type: 'forum_post', target_id: 'p9', reason: 'spam', note: 'looks spammy', title: 'Reported post', url: '/forum/post/x', created_at: '2026-11-21T00:00:00Z' }],
      next_cursor: null,
    })
    api.communityMembers.mockResolvedValue({
      items: [
        { ...author({ id: 'm1', handle: 'ravi', display_name: 'Ravi', verified: false }), role: 'member', joined_at: '2026-11-01T00:00:00Z' },
        { ...author({ id: 'm2', handle: 'sita', display_name: 'Sita', verified: false }), role: 'moderator', joined_at: '2026-11-01T00:00:00Z' },
      ],
      next_cursor: null,
    })
  })

  test('only owners and moderators get the Mod tools tab, with a badge for pending work', async () => {
    renderAt('/forum/community/indian-market')
    const tab = await screen.findByRole('tab', { name: /Mod tools/ })
    expect(await within(tab).findByLabelText('2 items need attention')).toBeInTheDocument()
  })

  test('regular members do not see it', async () => {
    api.community.mockResolvedValue(makeCommunity())
    renderAt('/forum/community/indian-market')
    await screen.findByRole('heading', { name: 'Indian Market' })
    expect(screen.queryByRole('tab', { name: /Mod tools/ })).not.toBeInTheDocument()
    expect(api.modQueue).not.toHaveBeenCalled()
  })

  test('?tab=mod opens the panel: approve, remove with reason, ban, make moderator', async () => {
    api.modPost.mockResolvedValue({ ok: true })
    api.ban.mockResolvedValue({ ok: true })
    api.addModerator.mockResolvedValue({ ok: true })
    renderAt('/forum/community/indian-market?tab=mod')
    expect(await screen.findByText('Held because: Contains links')).toBeInTheDocument()
    expect(screen.getByText('looks spammy', { exact: false })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(api.modPost).toHaveBeenCalledWith('p7', 'approve'))

    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0])
    let dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: 'Spam links' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(api.modPost).toHaveBeenCalledWith('p7', 'remove', 'Spam links'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    fireEvent.click(await screen.findByRole('button', { name: 'Ban Ravi' }))
    dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: 'Harassment' } })
    fireEvent.change(within(dialog).getByLabelText(/Ban until/), { target: { value: '2099-01-01' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ban' }))
    await waitFor(() => expect(api.ban).toHaveBeenCalled())
    const [slug, userId, body] = api.ban.mock.calls[0]
    expect([slug, userId, body.reason]).toEqual(['indian-market', 'm1', 'Harassment'])
    expect(body.until).toMatch(/^2099-01-01T/)

    fireEvent.click(await screen.findByRole('button', { name: 'Make Ravi a moderator' }))
    await waitFor(() => expect(api.addModerator).toHaveBeenCalledWith('indian-market', 'm1'))
    expect(screen.getByRole('button', { name: 'Remove Sita as moderator' })).toBeInTheDocument()
  }, 20000)

  test('the Banned list shows current bans and Unban lifts one', async () => {
    api.communityBans.mockResolvedValue({
      items: [
        { user: author({ id: 'b1', handle: 'tipster', display_name: 'Tipster', verified: false }), banned_until: '9999-12-31T23:59:59.000Z', permanent: true, reason: 'Repeated tip spam', banned_by: author({ id: 'o1', display_name: 'Owner' }) },
        { user: author({ id: 'b2', handle: 'brig', display_name: 'Brig', verified: false }), banned_until: '2099-01-01T00:00:00.000Z', permanent: false, reason: 'Brigading', banned_by: null },
      ],
      next_cursor: null,
    })
    api.unban.mockResolvedValue({ banned: false })
    renderAt('/forum/community/indian-market?tab=mod')
    const list = await screen.findByRole('list', { name: 'Banned members' })
    expect(within(list).getByText(/Permanent ban · Repeated tip spam · by Owner/)).toBeInTheDocument()
    expect(within(list).getByText(/Banned until .*2099/)).toBeInTheDocument()
    expect(api.communityBans).toHaveBeenCalledWith('indian-market', { cursor: undefined })
    const loadsBefore = api.communityBans.mock.calls.length
    // After the unban the server no longer lists Tipster; the list must reload and drop them.
    api.communityBans.mockResolvedValue({ items: [
      { user: author({ id: 'b2', handle: 'brig', display_name: 'Brig', verified: false }), banned_until: '2099-01-01T00:00:00.000Z', permanent: false, reason: 'Brigading', banned_by: null },
    ], next_cursor: null })
    fireEvent.click(within(list).getByRole('button', { name: 'Unban Tipster' }))
    await waitFor(() => expect(api.unban).toHaveBeenCalledWith('indian-market', 'b1'))
    await waitFor(() => expect(api.communityBans.mock.calls.length).toBeGreaterThan(loadsBefore))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Unban Tipster' })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Unban Brig' })).toBeInTheDocument()
  })

  test('server code NOT_A_MEMBER is shown in friendly words', async () => {
    api.addModerator.mockRejectedValue({ response: { status: 400, data: { code: 'NOT_A_MEMBER', error: 'x' } } })
    renderAt('/forum/community/indian-market?tab=mod')
    fireEvent.click(await screen.findByRole('button', { name: 'Make Ravi a moderator' }))
    await waitFor(() => expect(toastApi.error).toHaveBeenCalledWith(expect.stringMatching(/not a member/i)))
  })

  test('moderators (not owners) cannot manage moderators', async () => {
    api.community.mockResolvedValue(makeCommunity({ viewer: { is_member: true, role: 'moderator', is_banned: false } }))
    renderAt('/forum/community/indian-market?tab=mod')
    await screen.findByRole('button', { name: 'Ban Ravi' })
    expect(screen.queryByRole('button', { name: /moderator$/ })).not.toBeInTheDocument()
  })
})

describe('#2 cache is per viewer', () => {
  test('switching accounts clears cached data and refetches for the new viewer', async () => {
    api.feed.mockResolvedValueOnce({ items: [makePost({ title: 'User one saved this' })], next_cursor: null })
    const view = renderAt('/forum')
    expect(await screen.findByText('User one saved this')).toBeInTheDocument()
    api.feed.mockResolvedValueOnce({ items: [makePost({ id: 'p2', slug: 's2', title: 'User two feed' })], next_cursor: null })
    auth.user = { id: 'u2', display_name: 'Two' }
    view.rerender(tree('/forum'))
    expect(await screen.findByText('User two feed')).toBeInTheDocument()
    expect(screen.queryByText('User one saved this')).not.toBeInTheDocument()
    expect(api.feed).toHaveBeenCalledTimes(2)
  })

  test('logging in after browsing as a guest drops the guest cache', async () => {
    auth.user = null
    api.feed.mockResolvedValueOnce({ items: [makePost({ title: 'Guest view' })], next_cursor: null })
    const view = renderAt('/forum')
    expect(await screen.findByText('Guest view')).toBeInTheDocument()
    api.feed.mockResolvedValueOnce({ items: [makePost({ title: 'Member view', viewer: { vote: 1, saved: true } })], next_cursor: null })
    auth.user = { id: 'u1', display_name: 'Me' }
    view.rerender(tree('/forum'))
    expect(await screen.findByText('Member view')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upvote' })).toHaveAttribute('aria-pressed', 'true')
  })

  test('follow state does not leak to the next account', async () => {
    const view = renderAt('/forum')
    await screen.findByRole('heading', { name: 'Social Forum' })
    forumQueryClient.setQueryData(forumKeys.followState, { asha: true })
    auth.user = { id: 'u2', display_name: 'Two' }
    view.rerender(tree('/forum'))
    await screen.findByRole('heading', { name: 'Social Forum' })
    expect(forumQueryClient.getQueryData(forumKeys.followState) || {}).toEqual({})
  })
})

describe('#4 optimistic updates do not cancel first loads', () => {
  test('a pending first load still resolves after a vote', async () => {
    const qc = forumQueryClient
    qc.setQueryData(forumKeys.feed('all', {}), { pages: [{ items: [makePost()], next_cursor: null }], pageParams: [undefined] })
    let release
    const first = qc.fetchQuery({ queryKey: forumKeys.post('slow'), queryFn: () => new Promise((r) => { release = r }) })
    api.votePost.mockResolvedValue({ score: 11, upvotes: 13, downvotes: 2, vote: 1 })
    const wrapper = ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    const { result } = renderHook(() => useVotePost(), { wrapper })
    await result.current.mutateAsync({ post: makePost(), value: 1 })
    release({ id: 'slow' })
    await expect(first).resolves.toEqual({ id: 'slow' })
    expect(qc.getQueryData(forumKeys.post('slow'))).toEqual({ id: 'slow' })
  })
})

describe('#11 editing a post', () => {
  const mine = { ...makePost({ viewer: { vote: 0, saved: false, is_author: true, can_moderate: false } }), body: 'Body', links: [], attachments: [] }
  const open = async (over) => {
    api.post.mockResolvedValue({ ...mine, ...over })
    api.updatePost.mockResolvedValue({ ...mine, status: 'published', slug: 'nifty-view', url: '/forum/post/nifty-view' })
    renderAt('/forum/submit?edit=nifty-view')
    await screen.findByLabelText('Title')
  }

  test('published posts cannot be saved as drafts', async () => {
    await open({ status: 'published' })
    expect(screen.queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Publish' })).toBeInTheDocument()
  })

  test('pending posts cannot be saved as drafts; drafts can', async () => {
    await open({ status: 'pending' })
    expect(screen.queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument()
  })

  test('drafts keep Save draft', async () => {
    await open({ status: 'draft' })
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeInTheDocument()
  })

  test('community is fixed, and clearing the stock sends stock: null without community_id', async () => {
    await open({ status: 'published' })
    expect(screen.queryByRole('combobox', { name: 'Community' })).not.toBeInTheDocument()
    expect(screen.getByText(/cannot be changed/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Remove stock' }))
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    await waitFor(() => expect(api.updatePost).toHaveBeenCalled())
    const [id, payload] = api.updatePost.mock.calls[0]
    expect(id).toBe('p1')
    expect(payload.stock).toBeNull()
    expect('community_id' in payload).toBe(false)
  })
})

describe('#15 overlapping pages are de-duplicated', () => {
  test('a post repeated on page two appears once', async () => {
    api.feed
      .mockResolvedValueOnce({ items: [makePost({ id: 'p1', title: 'Dup post' })], next_cursor: 'c2' })
      .mockResolvedValueOnce({ items: [makePost({ id: 'p1', title: 'Dup post' }), makePost({ id: 'p2', slug: 's2', title: 'Fresh post' })], next_cursor: null })
    renderAt('/forum')
    await screen.findByText('Dup post')
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    await screen.findByText('Fresh post')
    expect(screen.getAllByText('Dup post')).toHaveLength(1)
  })
})

describe('#18 replies keep the thread sort', () => {
  test('Load more replies passes sort=new when the thread is sorted by newest', async () => {
    api.post.mockResolvedValue({ ...makePost(), body: 'b', links: [], attachments: [] })
    api.comments.mockResolvedValue({ items: [makeComment({ children: [], more_children: 1 })], next_cursor: null })
    api.replies.mockResolvedValue({ items: [], next_cursor: null })
    renderAt('/forum/post/nifty-view')
    await screen.findByText('First comment')
    fireEvent.change(screen.getByLabelText('Sort'), { target: { value: 'new' } })
    fireEvent.click(await screen.findByRole('button', { name: /Load more replies/ }))
    await waitFor(() => expect(api.replies).toHaveBeenCalledWith('k1', { cursor: undefined, sort: 'new' }))
  })
})

describe('#19 comment links scroll to and highlight the comment', () => {
  test('#comment-<id> is scrolled into view and highlighted once comments load', async () => {
    api.post.mockResolvedValue({ ...makePost(), body: 'b', links: [], attachments: [] })
    api.comments.mockResolvedValue({ items: [makeComment()], next_cursor: null })
    renderAt('/forum/post/nifty-view#comment-k1')
    await screen.findByText('First comment')
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled())
    expect(document.getElementById('comment-k1').className).toMatch(/ring-2/)
  })
})

describe('B1 failures are reported', () => {
  test('deleting a post while the API is down shows an error toast', async () => {
    api.feed.mockResolvedValue({ items: [makePost({ viewer: { vote: 0, saved: false, is_author: true, can_moderate: false } })], next_cursor: null })
    api.deletePost.mockRejectedValue(new Error('Network Error'))
    renderAt('/forum')
    await screen.findByText('Nifty outlook')
    openMenu('More actions for Nifty outlook')
    fireEvent.click(await screen.findByRole('menuitem', { name: /Delete/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(toastApi.error).toHaveBeenCalledWith(expect.stringMatching(/could not reach the server/i)))
  })

  test('a 5xx on a vote rolls back and toasts the server message', async () => {
    api.feed.mockResolvedValue({ items: [makePost()], next_cursor: null })
    api.votePost.mockRejectedValue({ response: { status: 500, data: { error: 'Vote failed on the server' } } })
    renderAt('/forum')
    fireEvent.click(await screen.findByRole('button', { name: 'Upvote' }))
    await waitFor(() => expect(toastApi.error).toHaveBeenCalledWith('Vote failed on the server'))
  })

  test('a banned member voting sees the ban message', async () => {
    api.feed.mockResolvedValue({ items: [makePost()], next_cursor: null })
    api.votePost.mockRejectedValue({ response: { status: 403, data: { code: 'BANNED', error: 'x' } } })
    renderAt('/forum')
    fireEvent.click(await screen.findByRole('button', { name: 'Upvote' }))
    await waitFor(() => expect(toastApi.error).toHaveBeenCalledWith("You're banned from this community."))
  })
})

describe('B2 pluralisation', () => {
  test('1 member / 1 post, not "1 members"', async () => {
    api.community.mockResolvedValue(makeCommunity({ member_count: 1, post_count: 1 }))
    renderAt('/forum/community/indian-market')
    expect(await screen.findByText(/^1 member · 1 post/)).toBeInTheDocument()
    expect(screen.queryByText(/1 members/)).not.toBeInTheDocument()
  })

  test('1 comment on a card', async () => {
    api.feed.mockResolvedValue({ items: [makePost({ comment_count: 1 })], next_cursor: null })
    renderAt('/forum')
    expect(await screen.findByRole('link', { name: '1 comment' })).toBeInTheDocument()
  })
})

describe('comments from banned users and empty trending tags', () => {
  test('a banned author renders as a deleted placeholder', async () => {
    api.post.mockResolvedValue({ ...makePost(), body: 'b', links: [], attachments: [] })
    api.comments.mockResolvedValue({ items: [{ id: 'k8', post_id: 'p1', status: 'deleted', body: null, author: null, children: [], more_children: 0, depth: 0 }], next_cursor: null })
    renderAt('/forum/post/nifty-view')
    expect(await screen.findByText('[deleted]')).toBeInTheDocument()
  })

  test('the forum renders when trending has no tags', async () => {
    api.trending.mockResolvedValue({ posts: [], stocks: [], communities: [], tags: [] })
    renderAt('/forum')
    expect(await screen.findByText('No trending posts yet.')).toBeInTheDocument()
  })
})
