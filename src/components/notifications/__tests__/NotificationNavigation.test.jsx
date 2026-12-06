import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { vi } from 'vitest'

const mocks = vi.hoisted(() => ({ me: vi.fn(), filter: vi.fn(), update: vi.fn() }))
vi.mock('@/lib/apiClient', () => ({
  User: { me: mocks.me },
  Notification: { filter: mocks.filter, update: mocks.update },
}))

const NotificationPanel = (await import('../NotificationPanel')).default

function Where() {
  const l = useLocation()
  return <p data-testid="where">{`${l.pathname}${l.search}${l.hash}`}</p>
}
const note = (over) => ({ id: 'n1', title: 'Someone replied', message: 'A reply', is_read: false, type: 'info', created_date: '2026-11-20T10:00:00Z', ...over })

const open = async (notifications) => {
  mocks.me.mockResolvedValue({ id: 'u1' })
  mocks.filter.mockResolvedValue(notifications)
  mocks.update.mockResolvedValue({})
  render(
    <MemoryRouter initialEntries={['/Dashboard']}>
      <Where />
      <Routes><Route path="*" element={<NotificationPanel />} /></Routes>
    </MemoryRouter>
  )
  const bell = await screen.findByRole('button', { name: /Notifications, \d+ unread/ }, { timeout: 3000 })
  fireEvent.click(bell)
}

describe('notification click-through', () => {
  beforeEach(() => vi.clearAllMocks())

  test('an action_url path navigates and marks the item read', async () => {
    await open([note({ action_url: '/forum/post/nifty-view#comment-4' })])
    fireEvent.click(await screen.findByText('Someone replied'))
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/forum/post/nifty-view#comment-4'))
    expect(mocks.update).toHaveBeenCalledWith('n1', { is_read: true })
  })

  test('it is keyboard operable', async () => {
    await open([note({ action_url: '/forum/u/asha' })])
    const item = (await screen.findByText('Someone replied')).closest('[role="button"]')
    expect(item).toHaveAttribute('tabindex', '0')
    fireEvent.keyDown(item, { key: 'Enter' })
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/forum/u/asha'))
  })

  test.each(['https://evil.com/x', '//evil.com', 'javascript:alert(1)', 'forum/post/x'])('does not navigate to %s', async (bad) => {
    await open([note({ action_url: bad })])
    fireEvent.click(await screen.findByText('Someone replied'))
    await waitFor(() => expect(mocks.update).toHaveBeenCalled())
    expect(screen.getByTestId('where')).toHaveTextContent('/Dashboard')
  })

  test('without an action_url it only marks the item read', async () => {
    await open([note({})])
    fireEvent.click(await screen.findByText('Someone replied'))
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('n1', { is_read: true }))
    expect(screen.getByTestId('where')).toHaveTextContent('/Dashboard')
  })
})
