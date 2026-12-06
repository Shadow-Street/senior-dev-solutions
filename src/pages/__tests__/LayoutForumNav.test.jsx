import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { USER_NAV_DEFAULTS } from '@/lib/navigationConfig'

vi.mock('@/components/context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', display_name: 'Me', app_role: 'user' }, logout: vi.fn() }) }))
vi.mock('@/components/hooks/useSubscription', () => ({ useSubscription: () => ({ subscription: null }) }))
vi.mock('@/components/dashboard/DashboardSearch', () => ({ default: () => <div /> }))
vi.mock('@/components/notifications/NotificationPanel', () => ({ default: () => <div /> }))
vi.mock('@/components/stocks/MarketStatusBadge', () => ({ default: () => <span /> }))
vi.mock('@/lib/platformSettingsApi', () => ({ usePublicConfig: () => ({}) }))

const Layout = (await import('../Layout')).default

const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Layout currentPageName="SocialForum"><p>page body</p></Layout>
    </MemoryRouter>
  )

beforeAll(() => {
  window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
})

describe('dashboard sidebar: Social Forum', () => {
  test('is listed after Community Poll and links to /forum', () => {
    renderAt('/Dashboard')
    const link = screen.getByRole('link', { name: 'Social Forum' })
    expect(link).toHaveAttribute('href', '/forum')
    const names = screen.getAllByRole('link').map((a) => a.textContent)
    expect(names.indexOf('Social Forum')).toBe(names.indexOf('Community Poll') + 1)
    expect(link.className.split(' ')).not.toContain('bg-sidebar-primary')
  })

  test.each(['/forum', '/forum/post/nifty-view', '/forum/community/indian-market', '/forum/u/asha'])('is active on %s', (path) => {
    renderAt(path)
    expect(screen.getByRole('link', { name: 'Social Forum' }).className.split(' ')).toContain('bg-sidebar-primary')
  })

  test('is not active on a lookalike path', () => {
    renderAt('/forumly')
    expect(screen.getByRole('link', { name: 'Social Forum' }).className.split(' ')).not.toContain('bg-sidebar-primary')
  })

  test('is a configurable user nav default', () => {
    const keys = USER_NAV_DEFAULTS.map((d) => d.key)
    expect(keys.indexOf('social_forum')).toBe(keys.indexOf('community_poll') + 1)
  })
})
