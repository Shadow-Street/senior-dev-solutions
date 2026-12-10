import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { vi } from 'vitest'

vi.mock('@/lib/subscriptionApi', async (importOriginal) => ({
  ...(await importOriginal()),
  lifetimeAdminApi: { searchUsers: vi.fn().mockResolvedValue([{ id: 'u1', name: 'Bob', email: 'bob@example.test', status: 'active' }]) },
}))
vi.mock('@/api/entities', () => ({ PromoCode: { create: vi.fn(), update: vi.fn(), delete: vi.fn() } }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import PromoCodeManager from '../PromoCodeManager'
import { PromoCode } from '@/api/entities'

// Rows exactly as the API returns them (the promo_codes model columns).
const percentCode = { id: '1', code: 'NEW50', discount_percent: 50, discount_amount: null, max_uses: 100, uses_count: 7, expires_at: '2030-06-15T00:00:00.000Z', is_active: true }
const flatCode = { id: '2', code: 'FLAT200', discount_percent: null, discount_amount: '200.00', max_uses: null, uses_count: 3, expires_at: null, is_active: false }

describe('Promo Code Management list', () => {
  it('shows real discount, usage and expiry instead of "undefined%", "/" and "No Expiry"', () => {
    const { container } = render(<PromoCodeManager promoCodes={[percentCode, flatCode]} setPromoCodes={() => {}} permissions={{ isSuperAdmin: true }} plans={[]} />)
    const rows = screen.getAllByRole('row').slice(1).map((r) => r.textContent)
    expect(rows[0]).toContain('NEW50')
    expect(rows[0]).toContain('50%')
    expect(rows[0]).toContain('7 / 100')
    expect(rows[0]).not.toContain('No Expiry')
    expect(rows[0]).toContain('Active')
    expect(rows[1]).toContain('₹200')
    expect(rows[1]).toContain('3 / Unlimited')
    expect(rows[1]).toContain('No Expiry')
    expect(rows[1]).toContain('Inactive')
    expect(container.textContent).not.toMatch(/undefined|NaN/)
  })

  it('says so when there are no codes', () => {
    render(<PromoCodeManager promoCodes={[]} setPromoCodes={() => {}} permissions={{ isSuperAdmin: true }} />)
    expect(screen.getByText('No promo codes yet.')).toBeTruthy()
  })
})

describe('Promo code lifetime + restrictions', () => {
  it('lists lifetime and restriction info', () => {
    render(<PromoCodeManager promoCodes={[{ ...percentCode, id: '3', code: 'LIFE', discount_percent: 100, grants_lifetime: true, allowed_user_ids: ['a', 'b'], allowed_roles: ['advisor'] }]} setPromoCodes={() => {}} permissions={{ isSuperAdmin: true }} />)
    const row = screen.getAllByRole('row')[1].textContent
    expect(row).toContain('Lifetime')
    expect(row).toContain('Only: 2 users · Advisor')
  })

  it('lifetime switch locks 100% and the payload carries grants_lifetime, allowed_user_ids and allowed_roles', async () => {
    PromoCode.create.mockResolvedValue({ id: '9', code: 'LIFE' })
    render(<PromoCodeManager promoCodes={[]} setPromoCodes={() => {}} permissions={{ isSuperAdmin: true }} plans={[]} />)
    fireEvent.click(screen.getByRole('button', { name: /Add Promo Code/ }))
    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: 'life' } })
    fireEvent.click(screen.getByRole('switch', { name: /Lifetime free access/ }))
    expect(screen.getByLabelText('Value')).toBeDisabled()
    expect(screen.getByLabelText('Value')).toHaveValue(100)
    fireEvent.change(screen.getByLabelText('Usage Limit'), { target: { value: '5' } })
    fireEvent.change(screen.getByLabelText('Search users by name or email'), { target: { value: 'bob' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }))
    expect(screen.getByRole('button', { name: 'Remove Bob' })).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Advisor'))
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(PromoCode.create).toHaveBeenCalled())
    expect(PromoCode.create.mock.calls[0][0]).toMatchObject({
      code: 'LIFE', discount_percent: 100, discount_amount: null, max_uses: 5,
      grants_lifetime: true, allowed_user_ids: ['u1'], allowed_roles: ['advisor'],
    })
  })

  it('refuses an unlimited lifetime code', async () => {
    PromoCode.create.mockClear()
    render(<PromoCodeManager promoCodes={[]} setPromoCodes={() => {}} permissions={{ isSuperAdmin: true }} plans={[]} />)
    fireEvent.click(screen.getByRole('button', { name: /Add Promo Code/ }))
    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: 'LIFE' } })
    fireEvent.click(screen.getByRole('switch', { name: /Lifetime free access/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    expect(PromoCode.create).not.toHaveBeenCalled()
  })
})
