import { render, screen, waitFor } from '@testing-library/react'
import { useContext } from 'react'
import { vi } from 'vitest'

vi.mock('@/api/entities', () => ({
  User: { me: vi.fn() },
  SubscriptionPlan: { list: vi.fn() },
}))
vi.mock('@/lib/subscriptionApi', async (importOriginal) => ({
  ...(await importOriginal()),
  subscriptionApi: { mine: vi.fn() },
}))

import { User, SubscriptionPlan } from '@/api/entities'
import { subscriptionApi } from '@/lib/subscriptionApi'
import { SubscriptionProvider, SubscriptionContext } from '../SubscriptionProvider'

function Probe() {
  const ctx = useContext(SubscriptionContext)
  if (ctx.isLoading) return <p>loading</p>
  return <p>plan:{ctx.subscription?.plan_type || 'none'} premium:{String(ctx.hasPremiumAccess())}</p>
}

// Live bug (2026-12-10): a super admin with lifetime Premium saw "You are on the Free plan" and Upgrade buttons,
// because staff skipped loading their subscription.
test('staff keep full access and still get their real subscription', async () => {
  User.me.mockResolvedValue({ id: 'u1', app_role: 'super_admin' })
  SubscriptionPlan.list.mockResolvedValue([{ id: 'p1', name: 'Premium' }])
  subscriptionApi.mine.mockResolvedValue({ status: 'active', plan_type: 'Premium', is_lifetime: true })
  render(<SubscriptionProvider><Probe /></SubscriptionProvider>)
  await waitFor(() => expect(screen.getByText('plan:Premium premium:true')).toBeInTheDocument(), { timeout: 4000 })
  expect(subscriptionApi.mine).toHaveBeenCalledTimes(1)
})
