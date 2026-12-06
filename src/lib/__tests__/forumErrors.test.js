import { forumErrorInfo } from '../forumApi'

const err = (status, code, error, url) => ({ response: { status, data: { code, error } }, config: { url } })

describe('forumErrorInfo: friendly messages for forum codes', () => {
  test.each([
    [403, 'STAFF_REMOVED', /only staff can restore/i],
    [403, 'OWN_CONTENT', /your own content/i],
    [400, 'NOT_A_MEMBER', /not a member/i],
    [403, 'ACCOUNT_TOO_NEW', /3 days old to create a community/i],
    [400, 'RESERVED_NAME', /reserved/i],
    [400, 'HANDLE_RESERVED', /handle is reserved/i],
    [400, 'REASON_REQUIRED', /reason/i],
    [400, 'COMMUNITY_IMMUTABLE', /another community/i],
    [400, 'ALREADY_PUBLISHED', /cannot be turned back into a draft/i],
    [403, 'BANNED', /banned from this community/i],
  ])('%s %s', (status, code, re) => {
    expect(forumErrorInfo(err(status, code, 'raw server text')).message).toMatch(re)
  })

  test('403 codes are kind forbidden', () => {
    expect(forumErrorInfo(err(403, 'BANNED')).kind).toBe('forbidden')
  })

  test('upload rate limit and plain rate limit differ', () => {
    expect(forumErrorInfo(err(429, undefined, undefined, '/files/upload?folder=forum')).message).toMatch(/upload limit/i)
    expect(forumErrorInfo(err(429)).message).toMatch(/too quickly/i)
  })

  test('forum upload type errors (400) show the server message', () => {
    expect(forumErrorInfo(err(400, undefined, 'Only images or PDF files are allowed here')).message).toBe('Only images or PDF files are allowed here')
  })

  test('REASON_REQUIRED and network failures', () => {
    expect(forumErrorInfo({}).kind).toBe('network')
  })
})
