import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'

const api = vi.hoisted(() => ({
  modPost: vi.fn(), modComment: vi.fn(), post: vi.fn(), community: vi.fn(),
  admin: { queue: vi.fn(), stats: vi.fn(), posts: vi.fn(), comments: vi.fn(), communities: vi.fn(), updateCommunity: vi.fn(), deleteCommunity: vi.fn(), settings: vi.fn(), saveSettings: vi.fn() },
}))
vi.mock('@/lib/forumApi', async (orig) => ({ ...(await orig()), forumApi: api }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

// recharts' ResponsiveContainer needs ResizeObserver, which jsdom lacks.
globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} }

const { default: ForumManagement } = await import('../ForumManagement')

const author = { id: 'u1', handle: 'asha', display_name: 'Asha', avatar_url: null, role_label: 'Member', verified: false }
const post = (over = {}) => ({
  id: 'p1', slug: 'hot-tip', url: '/forum/post/hot-tip', title: 'Hot tip', excerpt: 'Buy now', community: { id: 'c1', slug: 'nifty', name: 'Nifty Talk' },
  author, status: 'pending', score: 3, is_pinned: false, is_locked: false, created_at: '2026-11-20T10:00:00.000Z', review_reason: 'Contains blocked word', ...over,
})
const community = (over = {}) => ({
  id: 'c1', slug: 'nifty', name: 'Nifty Talk', member_count: 1200, post_count: 340, is_official: false, status: 'active', created_by: 'abcdef12-0000', created_at: '2026-10-01T00:00:00.000Z', ...over,
})
const STATS = {
  range: '30d', totals: { posts: 1234, comments: 5600, votes: 9000, communities: 12, members: 480 }, pending: { posts: 3, reports: 2 },
  daily: { posts: [{ date: '2026-11-19', count: 4 }, { date: '2026-11-20', count: 6 }], comments: [{ date: '2026-11-20', count: 9 }], votes: [], new_members: [] },
  top: { communities: [{ id: 'c1', slug: 'nifty', name: 'Nifty Talk', post_count: 340, member_count: 1200 }], posts: [{ id: 'p9', slug: 's', title: 'Best post', score: 88, comment_count: 12 }], stocks: [{ symbol: 'TCS', name: 'Tata Consultancy', post_count: 17 }] },
}
const SETTINGS = {
  require_approval_all: false, new_account_review_days: 3, link_filter: { enabled: true, max_links: 2, blocked_hosts: ['spam.example'] },
  blocked_words: ['guaranteed'], max_posts_per_day: 20, max_comments_per_hour: 60, allow_community_creation: true, min_account_age_days_to_create_community: 0,
}
const page = (items, next = null) => ({ items, next_cursor: next })
const err = (status, data = {}) => Object.assign(new Error('x'), { response: { status, data } })

const renderIt = (props = {}) => render(<MemoryRouter><ForumManagement {...props} /></MemoryRouter>)
const goTo = (name) => fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0 })

beforeEach(() => {
  vi.clearAllMocks()
  api.admin.stats.mockResolvedValue(STATS)
  api.admin.posts.mockResolvedValue(page([post()]))
  api.admin.queue.mockResolvedValue({ pending_posts: [post()], reports: [], next_cursor: null })
  api.admin.comments.mockResolvedValue(page([]))
  api.admin.communities.mockResolvedValue(page([community()]))
  api.admin.settings.mockResolvedValue(SETTINGS)
  api.modPost.mockResolvedValue({})
  api.modComment.mockResolvedValue({})
})

describe('Social Forum admin: overview', () => {
  it('renders every tab and the stat tiles for the default range', async () => {
    renderIt()
    for (const name of ['Overview', 'Approval queue', 'Posts', 'Comments', 'Communities', 'Reports and bans', 'Settings']) {
      expect(screen.getByRole('tab', { name })).toBeInTheDocument()
    }
    expect(await screen.findByText('Forum activity')).toBeInTheDocument()
    const tiles = await screen.findByRole('list', { name: 'Forum totals' })
    expect(within(tiles).getByText('1.2k')).toBeInTheDocument() // posts
    expect(within(tiles).getByText('Pending approvals')).toBeInTheDocument()
    expect(api.admin.stats).toHaveBeenCalledWith('30d')
    expect(screen.getByText('Tata Consultancy', { exact: false })).toBeInTheDocument()
    expect(screen.getByText('Best post')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /daily forum activity over 2 days/i })).toBeInTheDocument()
  })

  it('reloads for another range and links tiles to their tabs', async () => {
    renderIt()
    await screen.findByRole('list', { name: 'Forum totals' })
    fireEvent.change(screen.getByLabelText('Date range'), { target: { value: '7d' } })
    await waitFor(() => expect(api.admin.stats).toHaveBeenCalledWith('7d'))
    fireEvent.click(await screen.findByRole('button', { name: /pending approvals: 3/i }))
    expect(await screen.findByText(/held by the spam, link or new-account filters/i)).toBeInTheDocument()
  })

  it('explains a pending migration (503) and a 403', async () => {
    api.admin.stats.mockRejectedValueOnce(err(503, { code: 'MIGRATION_PENDING' }))
    const { unmount } = renderIt()
    expect(await screen.findByText('Forum tables are not created yet')).toBeInTheDocument()
    unmount()
    api.admin.stats.mockRejectedValueOnce(err(403, { error: 'Admin access required' }))
    renderIt()
    expect(await screen.findByRole('alert')).toHaveTextContent('Admin access required')
  })
})

describe('Social Forum admin: approval queue', () => {
  const open = async () => { renderIt(); goTo('Approval queue'); await screen.findByText('Hot tip') }

  it('shows the filter reason and loads only pending posts', async () => {
    await open()
    expect(api.admin.queue).toHaveBeenCalled()
    expect(screen.getByText(/Contains blocked word/)).toBeInTheDocument()
    expect(screen.getByText('Nifty Talk', { exact: false })).toBeInTheDocument()
  })

  it('approves a post through the moderation endpoint', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Approve Hot tip' }))
    await waitFor(() => expect(api.modPost).toHaveBeenCalledWith('p1', 'approve', undefined))
    expect(toast.success).toHaveBeenCalled()
  })

  it('removal needs a reason, then calls remove', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Hot tip' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))
    expect(await screen.findByText(/give a reason/i)).toBeInTheDocument()
    expect(api.modPost).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText(/reason/i), { target: { value: 'Pump and dump' } })
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(api.modPost).toHaveBeenCalledWith('p1', 'remove', 'Pump and dump'))
  })

  it('previews the full post as safe markdown', async () => {
    api.post.mockResolvedValue({ ...post(), body: 'Hello **bold** <img src=x onerror=alert(1)>', links: [], attachments: [], tags: [] })
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Preview Hot tip' }))
    expect(await screen.findByText('bold')).toBeInTheDocument()
    expect(api.post).toHaveBeenCalledWith('hot-tip')
    expect(document.querySelector('img[src="x"]')).toBeNull()
  })

  it('bulk approve asks for confirmation and runs one call per selected post', async () => {
    api.admin.queue.mockResolvedValue({ pending_posts: [post(), post({ id: 'p2', slug: 'two', title: 'Second' })], next_cursor: null })
    await open()
    await screen.findByText('Second')
    expect(screen.getByRole('button', { name: /approve selected/i })).toBeDisabled()
    fireEvent.click(screen.getByLabelText('Select all pending posts'))
    fireEvent.click(screen.getByRole('button', { name: /approve selected/i }))
    expect(await screen.findByText('Approve 2 post(s)?')).toBeInTheDocument()
    expect(api.modPost).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(api.modPost).toHaveBeenCalledTimes(2))
    expect(api.modPost).toHaveBeenCalledWith('p1', 'approve', undefined)
    expect(api.modPost).toHaveBeenCalledWith('p2', 'approve', undefined)
  })

  it('bulk remove requires a reason', async () => {
    await open()
    fireEvent.click(screen.getByLabelText('Select post Hot tip'))
    fireEvent.click(screen.getByRole('button', { name: /remove selected/i }))
    fireEvent.change(await screen.findByLabelText(/reason/i), { target: { value: 'Spam wave' } })
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(api.modPost).toHaveBeenCalledWith('p1', 'remove', 'Spam wave'))
  })

  it('shows an empty state', async () => {
    api.admin.queue.mockResolvedValue({ pending_posts: [], reports: [], next_cursor: null })
    renderIt(); goTo('Approval queue')
    expect(await screen.findByText('Nothing waiting for approval')).toBeInTheDocument()
  })
})

describe('Social Forum admin: posts and comments', () => {
  it('filters by status, community and text through the API', async () => {
    renderIt(); goTo('Posts')
    await screen.findByText('Hot tip')
    fireEvent.change(screen.getByLabelText('Post status'), { target: { value: 'removed' } })
    fireEvent.change(screen.getByLabelText('Community slug'), { target: { value: 'Nifty' } })
    fireEvent.change(screen.getByLabelText('Search post titles'), { target: { value: 'tip' } })
    await waitFor(() => expect(api.admin.posts).toHaveBeenCalledWith(expect.objectContaining({ status: 'removed', community: 'nifty', q: 'tip' })))
  })

  it('opens a post in a new tab and runs pin / lock / remove actions', async () => {
    api.admin.posts.mockResolvedValue(page([post({ status: 'published' })]))
    renderIt(); goTo('Posts')
    const link = await screen.findByRole('link', { name: /open hot tip in a new tab/i })
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('href', '/forum/post/hot-tip')
    fireEvent.click(screen.getByRole('button', { name: 'Pin Hot tip' }))
    await waitFor(() => expect(api.modPost).toHaveBeenCalledWith('p1', 'pin', undefined))
    fireEvent.click(screen.getByRole('button', { name: 'Lock Hot tip' }))
    await waitFor(() => expect(api.modPost).toHaveBeenCalledWith('p1', 'lock', undefined))
    fireEvent.click(screen.getByRole('button', { name: 'Remove Hot tip' }))
    fireEvent.change(await screen.findByLabelText(/reason/i), { target: { value: 'Off topic' } })
    fireEvent.click(screen.getByRole('button', { name: 'Remove post' }))
    await waitFor(() => expect(api.modPost).toHaveBeenCalledWith('p1', 'remove', 'Off topic'))
  })

  it('restores a removed post and offers unpin/unlock when set', async () => {
    api.admin.posts.mockResolvedValue(page([post({ id: 'r', title: 'Gone', status: 'removed' }), post({ id: 'q', title: 'Sticky', status: 'published', is_pinned: true, is_locked: true })]))
    renderIt(); goTo('Posts')
    fireEvent.click(await screen.findByRole('button', { name: 'Restore Gone' }))
    await waitFor(() => expect(api.modPost).toHaveBeenCalledWith('r', 'restore', undefined))
    expect(screen.getByRole('button', { name: 'Unpin Sticky' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Unlock Sticky' })).toBeInTheDocument()
  })

  it('loads more with the cursor', async () => {
    api.admin.posts.mockResolvedValueOnce(page([post({ status: 'published' })], 'CUR1')).mockResolvedValueOnce(page([post({ id: 'p5', title: 'Older', status: 'published' })]))
    renderIt(); goTo('Posts')
    await screen.findByText('Hot tip')
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('Older')).toBeInTheDocument()
    expect(api.admin.posts).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'CUR1' }))
  })

  it('comments: shows an empty state, filters, removes and restores', async () => {
    renderIt(); goTo('Comments')
    expect(await screen.findByText('No comments found')).toBeInTheDocument()
    const c = (id, status) => ({ id, body: `Body ${id}`, status, author, like_count: 1, created_at: '2026-11-20T10:00:00.000Z', post: { id: 'p1', slug: 'hot-tip', title: 'Hot tip', url: '/forum/post/hot-tip#c' } })
    api.admin.comments.mockResolvedValue(page([c('c1', 'published'), c('c2', 'removed')]))
    fireEvent.change(screen.getByLabelText('Comment status'), { target: { value: 'removed' } })
    await waitFor(() => expect(api.admin.comments).toHaveBeenCalledWith(expect.objectContaining({ status: 'removed' })))
    await screen.findByText('Body c1')
    fireEvent.click(screen.getByRole('button', { name: /restore comment by asha/i }))
    await waitFor(() => expect(api.modComment).toHaveBeenCalledWith('c2', 'restore', undefined))
    fireEvent.click(screen.getByRole('button', { name: /remove comment by asha/i }))
    fireEvent.change(await screen.findByLabelText(/reason/i), { target: { value: 'Abuse' } })
    fireEvent.click(screen.getByRole('button', { name: 'Remove comment' }))
    await waitFor(() => expect(api.modComment).toHaveBeenCalledWith('c1', 'remove', 'Abuse'))
  })

  it('shows an error state with a retry', async () => {
    api.admin.posts.mockRejectedValueOnce(err(503, { code: 'MIGRATION_PENDING' }))
    renderIt(); goTo('Posts')
    expect(await screen.findByText('Forum tables are not created yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})

describe('Social Forum admin: communities', () => {
  beforeEach(() => { api.admin.updateCommunity.mockResolvedValue({}); api.admin.deleteCommunity.mockResolvedValue({ deleted: true }) })

  it('lists communities and links to the community page', async () => {
    renderIt(); goTo('Communities')
    const link = await screen.findByRole('link', { name: /nifty talk/i })
    expect(link).toHaveAttribute('href', '/forum/community/nifty')
    expect(screen.getByText('1.2k')).toBeInTheDocument()
    expect(screen.getByText('Member abcdef12')).toBeInTheDocument()
  })

  it('shows the creator by name when the API sends one', async () => {
    api.admin.communities.mockResolvedValue(page([community({ creator: { ...author, display_name: 'Creator Cara', handle: 'cara' } })]))
    renderIt(); goTo('Communities')
    expect(await screen.findByText('Creator Cara')).toBeInTheDocument()
    expect(screen.queryByText('Member abcdef12')).not.toBeInTheDocument()
  })

  it('marks official, suspends and reactivates through PATCH', async () => {
    renderIt(); goTo('Communities')
    fireEvent.click(await screen.findByRole('button', { name: 'Mark Nifty Talk official' }))
    await waitFor(() => expect(api.admin.updateCommunity).toHaveBeenCalledWith('c1', { is_official: true }))
    fireEvent.click(screen.getByRole('button', { name: 'Suspend Nifty Talk' }))
    await waitFor(() => expect(api.admin.updateCommunity).toHaveBeenCalledWith('c1', { status: 'suspended' }))
  })

  it('reactivates a suspended community', async () => {
    api.admin.communities.mockResolvedValue(page([community({ status: 'suspended' })]))
    renderIt(); goTo('Communities')
    fireEvent.click(await screen.findByRole('button', { name: 'Reactivate Nifty Talk' }))
    await waitFor(() => expect(api.admin.updateCommunity).toHaveBeenCalledWith('c1', { status: 'active' }))
  })

  it('delete needs confirmation; official communities cannot be deleted', async () => {
    renderIt(); goTo('Communities')
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Nifty Talk' }))
    expect(api.admin.deleteCommunity).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: 'Delete community' }))
    await waitFor(() => expect(api.admin.deleteCommunity).toHaveBeenCalledWith('c1'))
  })

  it('disables delete for official communities', async () => {
    api.admin.communities.mockResolvedValue(page([community({ is_official: true })]))
    renderIt(); goTo('Communities')
    expect(await screen.findByRole('button', { name: 'Delete Nifty Talk' })).toBeDisabled()
  })

  it('shows moderators and filters by status', async () => {
    api.community.mockResolvedValue({ ...community(), moderators: [
      { ...author, id: 'm0', display_name: 'Owner Omar', handle: 'omar', community_role: 'owner' },
      { ...author, id: 'm1', display_name: 'Mod Mina', handle: 'mina', community_role: 'moderator' },
    ] })
    renderIt(); goTo('Communities')
    fireEvent.click(await screen.findByRole('button', { name: 'View moderators of Nifty Talk' }))
    expect(await screen.findByText('Mod Mina')).toBeInTheDocument()
    expect(screen.getByText('Owner')).toBeInTheDocument()
    expect(screen.getByText('Moderator')).toBeInTheDocument()
    expect(api.community).toHaveBeenCalledWith('nifty')
    fireEvent.keyDown(document.activeElement || document.body, { key: 'Escape' })
    fireEvent.change(screen.getByLabelText('Community status'), { target: { value: 'suspended' } })
    await waitFor(() => expect(api.admin.communities).toHaveBeenCalledWith(expect.objectContaining({ status: 'suspended' })))
  })
})

describe('Social Forum admin: settings', () => {
  it('loads values, validates, and saves the contract payload', async () => {
    api.admin.saveSettings.mockImplementation(async (p) => ({ ...SETTINGS, ...p }))
    renderIt(); goTo('Settings')
    const posts = await screen.findByLabelText('Posts per member per day')
    expect(posts).toHaveValue(20)
    expect(screen.getByText('guaranteed')).toBeInTheDocument()
    expect(screen.getByText('spam.example')).toBeInTheDocument()

    fireEvent.change(posts, { target: { value: '900' } })
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }))
    expect(await screen.findByText('Posts per day must be at most 500')).toBeInTheDocument()
    expect(api.admin.saveSettings).not.toHaveBeenCalled()

    fireEvent.change(posts, { target: { value: '30' } })
    const words = screen.getByLabelText('Blocked words and phrases')
    fireEvent.change(words, { target: { value: 'x' } })
    fireEvent.keyDown(words, { key: 'Enter' })
    expect(await screen.findByText(/2 to 50 characters/)).toBeInTheDocument()
    fireEvent.change(words, { target: { value: 'Pump And Dump' } })
    fireEvent.keyDown(words, { key: 'Enter' })
    fireEvent.click(screen.getByLabelText('Members can create communities'))
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }))

    await waitFor(() => expect(api.admin.saveSettings).toHaveBeenCalledTimes(1))
    expect(api.admin.saveSettings).toHaveBeenCalledWith({
      require_approval_all: false, allow_community_creation: false, new_account_review_days: 3, max_posts_per_day: 30, max_comments_per_hour: 60,
      min_account_age_days_to_create_community: 0,
      link_filter: { enabled: true, max_links: 2, blocked_hosts: ['spam.example'] }, blocked_words: ['guaranteed', 'pump and dump'],
    })
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Forum settings saved.'))
  })

  it('rejects a bad domain in the tag input', async () => {
    renderIt(); goTo('Settings')
    const hosts = await screen.findByLabelText('Blocked domains')
    fireEvent.change(hosts, { target: { value: 'not a domain' } })
    fireEvent.keyDown(hosts, { key: 'Enter' })
    expect(await screen.findByText(/plain domain/i)).toBeInTheDocument()
  })

  it('shows server field errors and a failure toast', async () => {
    api.admin.saveSettings.mockRejectedValue(err(400, { error: 'Invalid settings', code: 'INVALID_SETTINGS', fields: { max_posts_per_day: 'must be 1 to 500' } }))
    renderIt(); goTo('Settings')
    fireEvent.change(await screen.findByLabelText('Posts per member per day'), { target: { value: '25' } })
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }))
    expect(await screen.findByText('must be 1 to 500')).toBeInTheDocument()
    expect(toast.error).toHaveBeenCalledWith('Invalid settings')
  })

  it('shows the setup message when the forum tables are missing', async () => {
    api.admin.settings.mockRejectedValue(err(503, { code: 'MIGRATION_PENDING' }))
    renderIt(); goTo('Settings')
    expect(await screen.findByText('Forum tables are not created yet')).toBeInTheDocument()
  })
})

describe('Social Forum admin: reports panel', () => {
  it('points to Content Moderation instead of duplicating it', async () => {
    const setActiveTab = vi.fn()
    renderIt({ setActiveTab }); goTo('Reports and bans')
    expect(await screen.findByText(/waiting for a decision/i)).toHaveTextContent('2 open forum reports')
    fireEvent.click(screen.getByRole('button', { name: /open content moderation/i }))
    expect(setActiveTab).toHaveBeenCalledWith('content')
  })
})
