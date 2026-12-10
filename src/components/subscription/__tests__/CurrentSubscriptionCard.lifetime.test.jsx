import { render, screen } from '@testing-library/react'
import CurrentSubscriptionCard from '../CurrentSubscriptionCard'
import { isLifetimeSubscription, lifetimeErrorMessage } from '@/lib/subscriptionApi'

describe('lifetime subscription display', () => {
  it('shows Lifetime / never expires and no renew, cancel or autopay controls', () => {
    const { container } = render(
      <CurrentSubscriptionCard subscription={{ plan_type: 'vip', status: 'active', is_lifetime: true, end_date: '9999-12-31T00:00:00Z', auto_renew: false }} onRenew={() => {}} onCancel={() => {}} />,
    )
    expect(screen.getByText('Lifetime')).toBeInTheDocument()
    expect(screen.getByText(/Never expires/)).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
    expect(container.textContent).not.toMatch(/Auto-pay|Renew|Cancel|9999/)
  })

  it('detects lifetime by flag or by the 9999 sentinel', () => {
    expect(isLifetimeSubscription({ is_lifetime: true })).toBe(true)
    expect(isLifetimeSubscription({ end_date: '9999-12-31T00:00:00Z' })).toBe(true)
    expect(isLifetimeSubscription({ end_date: '2027-01-01T00:00:00Z' })).toBe(false)
    expect(isLifetimeSubscription(null)).toBe(false)
  })

  it('maps lifetime error codes', () => {
    const err = (code) => ({ response: { data: { error: 'raw', code } } })
    expect(lifetimeErrorMessage(err('LIFETIME_ACTIVE'))).toBe('You already have lifetime access.')
    expect(lifetimeErrorMessage(err('LIFETIME'))).toBe('You already have lifetime access.')
    expect(lifetimeErrorMessage(err('OTHER'))).toBe('raw')
  })
})
