import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { vi } from 'vitest'
import Login from '../Login'
import Register from '../Register'

const auth = vi.hoisted(() => ({ user: null, loading: false, login: vi.fn(), googleLogin: vi.fn(), refreshUser: vi.fn() }))
vi.mock('@/components/context/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/lib/platformSettingsApi', async (orig) => ({ ...(await orig()), usePublicConfig: () => ({ registration_enabled: true }) }))
vi.mock('@react-oauth/google', () => ({
  // eslint-disable-next-line react/prop-types
  GoogleLogin: ({ onSuccess }) => <button type="button" onClick={() => onSuccess({ credential: 'tok' })}>Continue with Google</button>,
}))

function Where() {
  const l = useLocation()
  return <p data-testid="where">{`${l.pathname}${l.search}${l.hash}`}</p>
}
const renderAt = (entry) =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Where />
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="*" element={<p>somewhere</p>} />
      </Routes>
    </MemoryRouter>
  )

beforeEach(() => {
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'x.apps.googleusercontent.com')
  auth.user = null
  auth.login.mockReset()
  auth.googleLogin.mockReset()
})
afterEach(() => vi.unstubAllEnvs())

const signIn = async () => {
  fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'a@b.co' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret123' } })
  fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }))
}

describe('Login honours a safe ?next=', () => {
  test('email sign-in returns to the exact forum post, hash included', async () => {
    auth.login.mockResolvedValue({ user: { role: 'user' } })
    renderAt('/login?next=%2Fforum%2Fpost%2Fnifty-view%23comment-4')
    await signIn()
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/forum/post/nifty-view#comment-4'))
  })

  test('Google sign-in honours it too', async () => {
    auth.googleLogin.mockResolvedValue({ user: { role: 'user' } })
    renderAt('/login?next=%2Fforum%2Fcommunity%2Findian-market')
    fireEvent.click(screen.getByRole('button', { name: /continue with google/i }))
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/forum/community/indian-market'))
  })

  test.each(['%2F%2Fevil.com', 'https%3A%2F%2Fevil.com', 'javascript%3Aalert(1)'])('ignores unsafe next %s', async (bad) => {
    auth.login.mockResolvedValue({ user: { role: 'user' } })
    renderAt(`/login?next=${bad}`)
    await signIn()
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/Dashboard'))
  })

  test('location.state.from still works when there is no next', async () => {
    auth.login.mockResolvedValue({ user: { role: 'user' } })
    renderAt({ pathname: '/login', state: { from: { pathname: '/Polls' } } })
    await signIn()
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/Polls'))
  })

  test('the Create one link passes next through', () => {
    renderAt('/login?next=%2Fforum%2Fpost%2Fx')
    expect(screen.getByRole('link', { name: 'Create one' })).toHaveAttribute('href', '/register?next=%2Fforum%2Fpost%2Fx')
  })

  test('the Create one link drops an unsafe next', () => {
    renderAt('/login?next=%2F%2Fevil.com')
    expect(screen.getByRole('link', { name: 'Create one' })).toHaveAttribute('href', '/register')
  })
})

describe('Register honours a safe ?next=', () => {
  test('the Sign in link passes next through', () => {
    renderAt('/register?next=%2Fforum%2Fpost%2Fx')
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login?next=%2Fforum%2Fpost%2Fx')
  })

  test('a signed-in member lands on next instead of the dashboard', async () => {
    auth.user = { id: 'u1' }
    renderAt('/register?next=%2Fforum%2Fpost%2Fx')
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/forum/post/x'))
  })

  test('an unsafe next falls back to the dashboard', async () => {
    auth.user = { id: 'u1' }
    renderAt('/register?next=%2F%2Fevil.com')
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/Dashboard'))
  })
})
