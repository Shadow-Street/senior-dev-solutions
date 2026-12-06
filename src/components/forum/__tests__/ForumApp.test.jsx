import { configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { vi } from 'vitest'
import { forumQueryClient } from '../useForumData'
import { author, makeCommunity, makePost, resetForumApi } from './forumTestUtils'

vi.mock('@/lib/forumApi', async (orig) => {
  const { createApiMock } = await import('./forumTestUtils')
  return { ...(await orig()), forumApi: createApiMock() }
})
const { forumApi: api } = await import('@/lib/forumApi')

const auth = vi.hoisted(() => ({ user: null, loading: false }))
vi.mock('@/components/context/AuthContext', () => ({ useAuth: () => auth }))
// The dashboard shell is covered by its own tests; here it is a marker.
vi.mock('@/pages/Layout', () => ({ default: ({ children }) => <div data-testid="member-shell">{children}</div> }))
vi.mock('@/components/hooks/usePlatformSettings', () => ({ usePlatformSettings: () => ({ settings: {} }) }))
vi.mock('@/components/home/HomeSections', () => ({ renderHomeFooter: () => <footer data-testid="home-footer" /> }))

// Pages load through React.lazy; the first import can be slow on a busy machine.
configure({ asyncUtilTimeout: 5000 })
const ForumApp = (await import('@/pages/forum/ForumApp')).default

function LocationProbe() {
  const l = useLocation()
  return <p data-testid="loc">{`${l.pathname}${l.search}${l.hash}`}</p>
}

const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <LocationProbe />
      <Routes>
        <Route path="/forum/*" element={<ForumApp />} />
        <Route path="/login" element={<p>login page</p>} />
      </Routes>
    </MemoryRouter>
  )

beforeEach(() => {
  forumQueryClient.clear()
  resetForumApi(api)
  auth.user = null
  auth.loading = false
})

describe('forum shell selection', () => {
  test('visitors get the public shell with Login and Register', async () => {
    renderAt('/forum')
    expect(await screen.findByTestId('forum-public-shell')).toBeInTheDocument()
    expect(screen.queryByTestId('member-shell')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Login' })).toHaveAttribute('href', '/login?next=%2Fforum')
    expect(screen.getByRole('link', { name: 'Register' })).toHaveAttribute('href', '/register?next=%2Fforum')
    expect(screen.getByTestId('home-footer')).toBeInTheDocument()
  })

  test('signed-in members get the dashboard shell, same page', async () => {
    auth.user = { id: 'u1', display_name: 'Me' }
    renderAt('/forum')
    expect(await screen.findByTestId('member-shell')).toBeInTheDocument()
    expect(screen.queryByTestId('forum-public-shell')).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Social Forum' })).toBeInTheDocument()
    expect(screen.getByText("Where India's investors think out loud.")).toBeInTheDocument()
  })

  test.each(['/forum/saved', '/forum/following', '/forum/mine', '/forum/discussions', '/forum/submit'])(
    'guests are sent from %s to login with a safe next',
    async (path) => {
      renderAt(path)
      expect(await screen.findByText('login page')).toBeInTheDocument()
      expect(screen.getByTestId('loc')).toHaveTextContent(`/login?next=${encodeURIComponent(path)}`)
    }
  )
})

describe('guest interactions', () => {
  beforeEach(() => {
    api.feed.mockResolvedValue({ items: [makePost()], next_cursor: null })
  })

  test('voting as a guest opens the sign-in prompt and never calls the API', async () => {
    renderAt('/forum')
    fireEvent.click(await screen.findByRole('button', { name: 'Upvote' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Sign in to join the discussion')).toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login?next=%2Fforum')
    expect(within(dialog).getByRole('link', { name: 'Create account' })).toHaveAttribute('href', '/register?next=%2Fforum')
    expect(api.votePost).not.toHaveBeenCalled()
  })

  test('the prompt on a post page returns to that exact post (path + hash)', async () => {
    api.post.mockResolvedValue({ ...makePost(), body: 'Body', links: [], attachments: [] })
    renderAt('/forum/post/nifty-view#discussion')
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in to join the discussion' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', `/login?next=${encodeURIComponent('/forum/post/nifty-view#discussion')}`)
  })

  test.each([['Save post'], ['Follow Asha Rao']])('%s as a guest prompts sign-in', async (name) => {
    renderAt('/forum')
    fireEvent.click(await screen.findByRole('button', { name }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(api.savePost).not.toHaveBeenCalled()
    expect(api.follow).not.toHaveBeenCalled()
  })
})

describe('feed', () => {
  test('shows loading, then post cards with chips, role line and counts', async () => {
    api.feed.mockResolvedValue({ items: [makePost()], next_cursor: null })
    renderAt('/forum')
    expect(screen.getByRole('status', { name: 'Loading posts' })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Nifty outlook' })).toHaveAttribute('href', '/forum/post/nifty-view')
    expect(screen.getByText('SEBI Registered Research Analyst')).toBeInTheDocument()
    expect(screen.getByText('Reliance Industries · RELIANCE')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Indian Market' })).toBeInTheDocument()
    expect(screen.getByText('Bullish View')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '3 comments' })).toBeInTheDocument()
    expect(api.feed).toHaveBeenCalledWith(expect.objectContaining({ sort: 'hot' }))
  })

  test('empty state', async () => {
    renderAt('/forum')
    expect(await screen.findByText('No posts yet')).toBeInTheDocument()
  })

  test('error state with retry; 503 MIGRATION_PENDING says the forum is being set up', async () => {
    api.feed.mockRejectedValueOnce({ response: { status: 503, data: { code: 'MIGRATION_PENDING', error: 'x' } } })
    renderAt('/forum')
    expect(await screen.findByText('The forum is being set up')).toBeInTheDocument()
    api.feed.mockResolvedValue({ items: [makePost()], next_cursor: null })
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('link', { name: 'Nifty outlook' })).toBeInTheDocument()
  })

  test('rate limit errors get a friendly message', async () => {
    api.feed.mockRejectedValueOnce({ response: { status: 429, data: {} } })
    renderAt('/forum')
    expect(await screen.findByText(/too quickly/i)).toBeInTheDocument()
  })

  test('sort routes request the matching API sort', async () => {
    renderAt('/forum/new')
    await waitFor(() => expect(api.feed).toHaveBeenCalledWith(expect.objectContaining({ sort: 'new' })))
    expect(screen.getByRole('link', { name: 'New' })).toHaveAttribute('aria-current', 'page')
  })

  test('infinite pagination: Load more fetches the next cursor page', async () => {
    api.feed
      .mockResolvedValueOnce({ items: [makePost({ id: 'p1', title: 'First post' })], next_cursor: 'c2' })
      .mockResolvedValueOnce({ items: [makePost({ id: 'p2', slug: 's2', title: 'Second post' })], next_cursor: null })
    renderAt('/forum')
    expect(await screen.findByText('First post')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('Second post')).toBeInTheDocument()
    expect(api.feed).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'c2' }))
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
    expect(screen.getByText('First post')).toBeInTheDocument()
  })

  test('infinite scroll: the IntersectionObserver sentinel loads the next page', async () => {
    let trigger
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb) { trigger = () => cb([{ isIntersecting: true }]) }
      observe() {}
      disconnect() {}
    })
    api.feed
      .mockResolvedValueOnce({ items: [makePost({ id: 'p1', title: 'First post' })], next_cursor: 'c2' })
      .mockResolvedValueOnce({ items: [makePost({ id: 'p2', slug: 's2', title: 'Second post' })], next_cursor: null })
    renderAt('/forum')
    await screen.findByText('First post')
    trigger()
    expect(await screen.findByText('Second post')).toBeInTheDocument()
    vi.unstubAllGlobals()
  })
})

describe('voting (member)', () => {
  beforeEach(() => {
    auth.user = { id: 'u1', display_name: 'Me' }
    api.feed.mockResolvedValue({ items: [makePost()], next_cursor: null })
  })

  test('optimistically updates the score and pressed state, then settles on the server numbers', async () => {
    let resolve
    api.votePost.mockReturnValue(new Promise((r) => { resolve = r }))
    renderAt('/forum')
    const up = await screen.findByRole('button', { name: 'Upvote' })
    expect(up).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(up)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Upvote' })).toHaveAttribute('aria-pressed', 'true'))
    expect(screen.getByLabelText('Score 11')).toBeInTheDocument()
    expect(api.votePost).toHaveBeenCalledWith('p1', 1)
    resolve({ score: 11, upvotes: 13, downvotes: 2, vote: 1 })
    await waitFor(() => expect(screen.getByLabelText('Score 11')).toBeInTheDocument())
  })

  test('clicking the active arrow clears the vote (value 0)', async () => {
    api.feed.mockResolvedValue({ items: [makePost({ score: 11, viewer: { vote: 1, saved: false } })], next_cursor: null })
    api.votePost.mockResolvedValue({ score: 10, upvotes: 12, downvotes: 2, vote: 0 })
    renderAt('/forum')
    fireEvent.click(await screen.findByRole('button', { name: 'Upvote' }))
    await waitFor(() => expect(api.votePost).toHaveBeenCalledWith('p1', 0))
    await waitFor(() => expect(screen.getByLabelText('Score 10')).toBeInTheDocument())
  })

  test('switching from up to down moves the score by two', async () => {
    api.feed.mockResolvedValue({ items: [makePost({ score: 11, viewer: { vote: 1, saved: false } })], next_cursor: null })
    api.votePost.mockReturnValue(new Promise(() => {}))
    renderAt('/forum')
    fireEvent.click(await screen.findByRole('button', { name: 'Downvote' }))
    await waitFor(() => expect(screen.getByLabelText('Score 9')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Downvote' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Upvote' })).toHaveAttribute('aria-pressed', 'false')
  })

  test('rolls back when the server rejects the vote', async () => {
    api.votePost.mockRejectedValue({ response: { status: 429, data: {} } })
    renderAt('/forum')
    fireEvent.click(await screen.findByRole('button', { name: 'Upvote' }))
    await waitFor(() => expect(api.votePost).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Upvote' })).toHaveAttribute('aria-pressed', 'false'))
    expect(screen.getByLabelText('Score 10')).toBeInTheDocument()
  })

  test('save toggles optimistically and rolls back on failure', async () => {
    api.savePost.mockRejectedValue({ response: { status: 500, data: {} } })
    renderAt('/forum')
    fireEvent.click(await screen.findByRole('button', { name: 'Save post' }))
    await waitFor(() => expect(api.savePost).toHaveBeenCalledWith('p1', true))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save post' })).toHaveAttribute('aria-pressed', 'false'))
  })
})

describe('community join / leave', () => {
  beforeEach(() => {
    auth.user = { id: 'u1', display_name: 'Me' }
    api.community.mockResolvedValue(makeCommunity())
    api.communities.mockResolvedValue({ items: [makeCommunity()], next_cursor: null })
  })

  test('joining updates the button and member count, leaving reverses it', async () => {
    api.membership.mockImplementation((slug, member) => Promise.resolve({ is_member: member, member_count: member ? 101 : 100 }))
    renderAt('/forum/community/indian-market')
    expect(await screen.findByRole('heading', { name: 'Indian Market' })).toBeInTheDocument()
    expect(screen.getByText(/100 members/)).toBeInTheDocument()
    const join = screen.getAllByRole('button', { name: 'Join Indian Market' })[0]
    fireEvent.click(join)
    await waitFor(() => expect(api.membership).toHaveBeenCalledWith('indian-market', true))
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Leave Indian Market' }).length).toBeGreaterThan(0))
    expect(screen.getByText(/101 members/)).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: 'Leave Indian Market' })[0])
    await waitFor(() => expect(api.membership).toHaveBeenLastCalledWith('indian-market', false))
    await waitFor(() => expect(screen.getByText(/100 members/)).toBeInTheDocument())
  })

  test('a 404 community shows a not-found state', async () => {
    api.community.mockRejectedValue({ response: { status: 404, data: { error: 'Community not found' } } })
    renderAt('/forum/community/nope')
    expect(await screen.findByText('Not found')).toBeInTheDocument()
  })
})

describe('profile follow', () => {
  const profile = (following, followers = 5) => ({
    author: author(), bio: 'Analyst', interests: ['IPOs'], joined_at: '2025-01-01T00:00:00Z',
    counts: { posts: 4, comments: 2, followers, following: 1 }, viewer: { is_self: false, is_following: following },
  })

  test('follow updates the button and follower count; failure rolls back', async () => {
    auth.user = { id: 'u1', display_name: 'Me' }
    api.profile.mockResolvedValue(profile(false))
    api.follow.mockResolvedValue({ following: true, followers: 6 })
    renderAt('/forum/u/asha')
    expect(await screen.findByRole('heading', { name: /Asha Rao/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Follow Asha Rao' }))
    await waitFor(() => expect(api.follow).toHaveBeenCalledWith('asha', true))
    expect(await screen.findByRole('button', { name: 'Unfollow Asha Rao' })).toBeInTheDocument()
    expect(screen.getByText('6')).toBeInTheDocument()
  })

  test('rolls back on error', async () => {
    auth.user = { id: 'u1', display_name: 'Me' }
    api.profile.mockResolvedValue(profile(false))
    api.follow.mockRejectedValue({ response: { status: 500, data: {} } })
    renderAt('/forum/u/asha')
    fireEvent.click(await screen.findByRole('button', { name: 'Follow Asha Rao' }))
    await waitFor(() => expect(api.follow).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Follow Asha Rao' })).toBeInTheDocument())
    expect(screen.getByText('5')).toBeInTheDocument()
  })

  test('own profile shows Edit profile instead of Follow', async () => {
    auth.user = { id: 'a1', display_name: 'Asha' }
    api.profile.mockResolvedValue({ ...profile(false), viewer: { is_self: true, is_following: false } })
    renderAt('/forum/u/asha')
    expect(await screen.findByRole('button', { name: /Edit profile/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Follow Asha/ })).not.toBeInTheDocument()
  })
})

describe('search posts pagination', () => {
  test('Load more on the Posts tab uses next_cursor', async () => {
    api.search
      .mockResolvedValueOnce({ posts: [makePost({ id: 'p1', title: 'Hit one' })], communities: [], users: [], stocks: [], next_cursor: 'sc2' })
      .mockResolvedValueOnce({ posts: [makePost({ id: 'p2', slug: 's2', title: 'Hit two' })], next_cursor: null })
    renderAt('/forum/search?q=tcs&type=posts')
    expect(await screen.findByText('Hit one')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('Hit two')).toBeInTheDocument()
    expect(api.search).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'tcs', type: 'posts', cursor: 'sc2' }))
    expect(screen.getByText('Hit one')).toBeInTheDocument()
  })
})
