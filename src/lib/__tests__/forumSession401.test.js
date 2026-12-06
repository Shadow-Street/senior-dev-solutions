import { vi } from 'vitest'
import axios from 'axios'
import apiClient from '@/lib/apiClient'

// A reader on a public forum page whose stored token cannot be refreshed must
// keep the page: the session is cleared but there is no redirect to /login.
const reject401 = (config) =>
  Promise.reject(Object.assign(new Error('401'), { config, response: { status: 401, data: { error: 'Invalid or expired token' } } }))

describe('endSession on forum pages', () => {
  const originalAdapter = apiClient.defaults.adapter
  let hrefSetter

  const at = (pathname) => {
    hrefSetter = vi.fn()
    vi.spyOn(window, 'location', 'get').mockReturnValue({ pathname, set href(v) { hrefSetter(v) } })
  }

  beforeEach(() => {
    localStorage.setItem('accessToken', 'expired')
    localStorage.setItem('refreshToken', 'revoked')
    vi.spyOn(axios, 'post').mockRejectedValue({ response: { status: 401, data: { error: 'Invalid refresh token' } } })
    apiClient.defaults.adapter = reject401
  })
  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter
    vi.restoreAllMocks()
    localStorage.clear()
  })

  test.each(['/forum', '/forum/post/nifty-view', '/forum/u/asha'])('keeps the reader on %s', async (path) => {
    at(path)
    await expect(apiClient.get('/forum/feed')).rejects.toBeTruthy()
    expect(hrefSetter).not.toHaveBeenCalled()
    expect(localStorage.getItem('accessToken')).toBeNull()
    expect(localStorage.getItem('refreshToken')).toBeNull()
  })

  test('announces the ended session so the auth context can drop its user', async () => {
    vi.restoreAllMocks()
    vi.spyOn(axios, 'post').mockRejectedValue({ response: { status: 401, data: { error: 'Invalid refresh token' } } })
    window.history.pushState({}, '', '/forum/post/x')
    const heard = vi.fn()
    window.addEventListener('protocall:session-ended', heard)
    await expect(apiClient.get('/forum/feed')).rejects.toBeTruthy()
    window.removeEventListener('protocall:session-ended', heard)
    expect(heard).toHaveBeenCalledTimes(1)
  })

  test('does not announce it from other pages (they redirect instead)', async () => {
    vi.restoreAllMocks()
    vi.spyOn(axios, 'post').mockRejectedValue({ response: { status: 401, data: { error: 'Invalid refresh token' } } })
    window.history.pushState({}, '', '/Dashboard')
    const heard = vi.fn()
    window.addEventListener('protocall:session-ended', heard)
    await expect(apiClient.get('/auth/me')).rejects.toBeTruthy()
    window.removeEventListener('protocall:session-ended', heard)
    expect(heard).not.toHaveBeenCalled()
  })

  test('a forum read whose token cannot be refreshed is replayed once as a guest', async () => {
    at('/forum')
    let calls = 0
    apiClient.defaults.adapter = (config) => {
      calls += 1
      if (config.headers?.Authorization) return reject401(config)
      return Promise.resolve({ data: { items: [] }, status: 200, statusText: 'OK', headers: {}, config })
    }
    const res = await apiClient.get('/forum/feed')
    expect(res.data).toEqual({ items: [] })
    expect(calls).toBe(2)
    expect(localStorage.getItem('accessToken')).toBeNull()
  })

  test('still redirects from other pages', async () => {
    at('/Dashboard')
    await expect(apiClient.get('/auth/me')).rejects.toBeTruthy()
    expect(hrefSetter).toHaveBeenCalledWith('/login')
  })

  test('does not treat /forumly or /SocialForum as the forum', async () => {
    at('/forumly')
    await expect(apiClient.get('/auth/me')).rejects.toBeTruthy()
    expect(hrefSetter).toHaveBeenCalledWith('/login')
  })
})
