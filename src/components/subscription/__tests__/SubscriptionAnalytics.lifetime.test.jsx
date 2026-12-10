import { render, screen, waitFor } from '@testing-library/react'
import { vi } from 'vitest'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('@/lib/apiClient', () => ({ default: { get: vi.fn() } }))

import apiClient from '@/lib/apiClient'
import SubscriptionAnalytics from '../SubscriptionAnalytics'

describe('My subscriptions: lifetime plan', () => {
  it('shows Lifetime and Never expires, with no auto-renew, progress or cancellation notice', async () => {
    apiClient.get.mockImplementation((url) => Promise.resolve({
      data: url.includes('my-analytics')
        ? { totalSpent: 0, currentSubscription: { plan_type: 'VIP', billing_cycle: 'monthly', start_date: '2026-12-01T00:00:00Z', end_date: '9999-12-31T00:00:00Z', is_lifetime: true } }
        : url.includes('autopay') ? { autopayEnabled: false, cancelAtPeriodEnd: true } : [],
    }))
    const { container } = render(<SubscriptionAnalytics />)
    expect(await screen.findByText('Lifetime')).toBeInTheDocument()
    await waitFor(() => expect(screen.getAllByText('Never expires').length).toBeGreaterThan(0))
    expect(container.textContent).not.toMatch(/Auto-renew|days remaining|Subscription Cancelled|9999|NaN/)
  })
})
