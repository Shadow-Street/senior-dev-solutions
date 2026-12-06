import { authUrl, nextFromSearch, pathOf, safeNext } from '../safeNext'

describe('safeNext', () => {
  test.each([
    '/forum/post/abc',
    '/forum/post/abc#comment-4',
    '/forum?stock=TCS&sort=new',
    '/Dashboard',
  ])('accepts same-origin path %s', (value) => {
    expect(safeNext(value)).toBe(value)
  })

  test.each([
    '//evil.com',
    '//evil.com/forum',
    'https://evil.com',
    'http://evil.com/forum',
    'javascript:alert(1)',
    '/\\evil.com',
    '/\\/evil.com',
    'forum/post/x',
    '',
    '   ',
    '/forum\n//evil.com',
    '/login',
    '/register?next=/x',
    null,
    undefined,
    42,
    { toString: () => '/x' },
  ])('rejects %s', (value) => {
    expect(safeNext(value)).toBeNull()
  })

  test('reads and validates ?next= from a search string', () => {
    expect(nextFromSearch('?next=%2Fforum%2Fpost%2Fx%23c1')).toBe('/forum/post/x#c1')
    expect(nextFromSearch('?next=%2F%2Fevil.com')).toBeNull()
    expect(nextFromSearch('?next=https%3A%2F%2Fevil.com')).toBeNull()
    expect(nextFromSearch('')).toBeNull()
  })

  test('builds auth links that carry only a safe next', () => {
    expect(authUrl('/login', '/forum/post/x#c1')).toBe('/login?next=%2Fforum%2Fpost%2Fx%23c1')
    expect(authUrl('/login', '//evil.com')).toBe('/login')
    expect(authUrl('/register', null)).toBe('/register')
  })

  test('pathOf joins pathname, search and hash', () => {
    expect(pathOf({ pathname: '/forum/post/x', search: '?a=1', hash: '#c' })).toBe('/forum/post/x?a=1#c')
  })
})
