import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { vi } from 'vitest'

const api = vi.hoisted(() => ({ status: vi.fn(), refresh: vi.fn() }))
vi.mock('@/lib/marketDataAdminApi', () => ({
  indianApiAdminApi: api,
  marketDataErrorMessage: (e, fallback) => e?.response?.data?.error || fallback,
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

const { default: ManageIndianApi } = await import('../ManageIndianApi')

const status = (over = {}) => ({
  configured: true, period: '2026-12', used: 12, cap: 450, provider_limit: 500,
  feeds: [
    { feed: 'nse_most_active', group: 'close', fetched_at: '2026-12-08T10:15:00Z', last_error: null, stale: false },
    { feed: 'news', group: 'daily', fetched_at: null, last_error: 'rate_limited', stale: true },
  ],
  ...over,
})

describe('IndianAPI panel', () => {
  beforeEach(() => { Object.values(api).forEach((f) => f.mockReset()); toast.success.mockClear(); toast.error.mockClear() })

  it('shows the budget and per-feed state', async () => {
    api.status.mockResolvedValue(status())
    render(<ManageIndianApi />)
    expect(await screen.findByText('12 / 450')).toBeInTheDocument()
    expect(screen.getByText(/438 left/)).toBeInTheDocument()
    expect(screen.getByText('NSE most active')).toBeInTheDocument()
    expect(screen.getByText('rate limited')).toBeInTheDocument()
  })

  it('refreshes and reports feeds that were not refreshed', async () => {
    api.status.mockResolvedValue(status())
    api.refresh.mockResolvedValue({ results: { nse_most_active: 'ok', news: 'budget_exhausted' }, status: status({ used: 13 }) })
    render(<ManageIndianApi />)
    fireEvent.click(await screen.findByRole('button', { name: /refresh all feeds/i }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Market news (budget exhausted)')))
    expect(await screen.findByText('13 / 450')).toBeInTheDocument()
  })

  it('disables refresh when the key is not configured or the budget is spent', async () => {
    api.status.mockResolvedValue(status({ used: 450 }))
    render(<ManageIndianApi />)
    expect(await screen.findByRole('button', { name: /refresh all feeds/i })).toBeDisabled()
  })
})
