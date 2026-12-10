import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { vi } from 'vitest'

// jsdom lacks these; Radix Select calls them when it opens.
Element.prototype.scrollIntoView = vi.fn()
Element.prototype.hasPointerCapture = vi.fn()
Element.prototype.releasePointerCapture = vi.fn()

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/lib/subscriptionApi', async (importOriginal) => ({
  ...(await importOriginal()),
  lifetimeAdminApi: { searchUsers: vi.fn(), eligiblePlans: vi.fn(), list: vi.fn(), grant: vi.fn(), revoke: vi.fn(), history: vi.fn() },
}))

import { lifetimeAdminApi as api } from '@/lib/subscriptionApi'
import LifetimeManager from '../LifetimeManager'

const holder = { user: { id: 'u9', name: 'Asha Rao', email: 'asha@example.test' }, plan: 'Premium', source: 'admin', granted_at: '2026-12-01T00:00:00Z', granted_by: 'Root', revoked_at: null, reason: 'Founder' }

async function mount() {
  render(<LifetimeManager permissions={{ canEdit: true }} />)
  await screen.findByText('Asha Rao')
}

async function fillGrantForm() {
  fireEvent.change(screen.getByLabelText('Search users by name or email'), { target: { value: 'bob' } })
  fireEvent.click(await screen.findByRole('button', { name: 'Select' }))
  fireEvent.click(screen.getByRole('combobox', { name: /plan/i }))
  fireEvent.click(await screen.findByRole('option', { name: 'VIP' }))
  fireEvent.change(screen.getByLabelText(/Reason \(required, kept/), { target: { value: 'Partner deal' } })
}

describe('LifetimeManager', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.eligiblePlans.mockResolvedValue([{ id: 'p2', name: 'VIP' }])
    api.list.mockResolvedValue({ items: [holder], total: 1, page: 1 })
    api.searchUsers.mockResolvedValue([{ id: 'u1', name: 'Bob', email: 'bob@example.test', status: 'active' }])
  })

  it('grants lifetime access after confirmation, sending plan and reason', async () => {
    api.grant.mockResolvedValue({ subscription: {} })
    await mount()
    expect(screen.getByRole('button', { name: 'Grant lifetime access' })).toBeDisabled()
    await fillGrantForm()
    fireEvent.click(screen.getByRole('button', { name: 'Grant lifetime access' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Grant' }))
    await waitFor(() => expect(api.grant).toHaveBeenCalledWith('u1', { plan_id: 'p2', reason: 'Partner deal' }))
    expect(toast.success).toHaveBeenCalled()
    expect(api.list.mock.calls.length).toBeGreaterThan(1) // list reloaded
  })

  it.each([
    ['AUTOPAY_ACTIVE', /cancel autopay first/i],
    ['ALREADY_LIFETIME', /already has lifetime/i],
    ['USER_INACTIVE', /not active/i],
    ['PLAN_INVALID', /cannot be granted/i],
  ])('maps %s to a friendly message', async (code, pattern) => {
    api.grant.mockRejectedValue({ response: { status: 409, data: { error: 'raw', code } } })
    await mount()
    await fillGrantForm()
    fireEvent.click(screen.getByRole('button', { name: 'Grant lifetime access' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Grant' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(pattern)))
  })

  it('revoking needs a reason, then calls the API', async () => {
    api.revoke.mockResolvedValue({ revoked: true })
    await mount()
    fireEvent.click(screen.getByRole('button', { name: 'Revoke lifetime for Asha Rao' }))
    const dialog = await screen.findByRole('dialog')
    const confirm = within(dialog).getByRole('button', { name: 'Revoke' })
    expect(confirm).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: 'Contract ended' } })
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)
    await waitFor(() => expect(api.revoke).toHaveBeenCalledWith('u9', { reason: 'Contract ended' }))
  })

  it('NO_LIFETIME on revoke shows its message', async () => {
    api.revoke.mockRejectedValue({ response: { status: 404, data: { error: 'x', code: 'NO_LIFETIME' } } })
    await mount()
    fireEvent.click(screen.getByRole('button', { name: 'Revoke lifetime for Asha Rao' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: 'abc' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Revoke' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This user has no active lifetime access.'))
  })

  it('shows history for a holder', async () => {
    api.history.mockResolvedValue([{ action: 'granted', plan_name: 'Premium', actor_name: 'Root', reason: 'Founder', at: '2026-12-01T00:00:00Z' }])
    await mount()
    fireEvent.click(screen.getByRole('button', { name: 'History for Asha Rao' }))
    expect(await screen.findByText(/Reason: Founder/)).toBeInTheDocument()
    expect(api.history).toHaveBeenCalledWith('u9')
  })

  it('empty and error states', async () => {
    api.list.mockResolvedValueOnce({ items: [], total: 0 })
    render(<LifetimeManager permissions={{ canEdit: true }} />)
    expect(await screen.findByText(/No active lifetime holders found/)).toBeInTheDocument()
  })

  it('error state offers retry', async () => {
    api.list.mockRejectedValueOnce({ response: { data: { error: 'boom' } } })
    render(<LifetimeManager permissions={{ canEdit: true }} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('boom')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument()
  })
})
