import { act, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Provider } from 'react-redux'
import { vi } from 'vitest'
import { store } from '@/store'

vi.mock('@/lib/apiClient', () => ({ authAPI: { me: vi.fn(), logout: vi.fn(), login: vi.fn(), googleLogin: vi.fn() } }))
const { authAPI } = await import('@/lib/apiClient')
const { AuthProvider, useAuth } = await import('../AuthContext')

function Who() {
  const { user, loading } = useAuth()
  return <p data-testid="who">{loading ? 'loading' : user ? `user:${user.id}` : 'guest'}</p>
}

describe('AuthProvider and the forum session-ended event', () => {
  beforeEach(() => {
    localStorage.setItem('accessToken', 'tok')
    authAPI.me.mockResolvedValue({ id: 'u1', display_name: 'Me' })
  })
  afterEach(() => localStorage.clear())

  test('drops the user when apiClient reports the session ended', async () => {
    render(
      <Provider store={store}>
        <MemoryRouter><AuthProvider><Who /></AuthProvider></MemoryRouter>
      </Provider>
    )
    await waitFor(() => expect(screen.getByTestId('who')).toHaveTextContent('user:u1'))
    act(() => { window.dispatchEvent(new window.CustomEvent('protocall:session-ended')) })
    expect(screen.getByTestId('who')).toHaveTextContent('guest')
  })
})
