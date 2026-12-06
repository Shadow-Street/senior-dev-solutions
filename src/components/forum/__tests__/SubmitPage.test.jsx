import { configure, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { vi } from 'vitest'
import { forumQueryClient } from '../useForumData'
import { makeCommunity, resetForumApi } from './forumTestUtils'

vi.mock('@/lib/forumApi', async (orig) => {
  const { createApiMock } = await import('./forumTestUtils')
  return { ...(await orig()), forumApi: createApiMock() }
})
const { forumApi: api } = await import('@/lib/forumApi')

const auth = vi.hoisted(() => ({ user: { id: 'u1', display_name: 'Me' }, loading: false }))
vi.mock('@/components/context/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/pages/Layout', () => ({ default: ({ children }) => <div>{children}</div> }))
vi.mock('@/components/hooks/usePlatformSettings', () => ({ usePlatformSettings: () => ({ settings: {} }) }))
vi.mock('@/components/home/HomeSections', () => ({ renderHomeFooter: () => <footer /> }))
// The stock picker talks to the market API; here it is a one-button stand-in.
vi.mock('@/components/stocks/StockSearch', () => ({
  default: ({ onStockSelect }) => <button type="button" onClick={() => onStockSelect({ symbol: 'TCS', company_name: 'Tata Consultancy', exchange: 'NSE' })}>Pick TCS</button>,
}))
const upload = vi.hoisted(() => vi.fn())
vi.mock('@/api/integrations', () => ({ UploadFile: upload }))

// Pages load through React.lazy; the first import can be slow on a busy machine.
configure({ asyncUtilTimeout: 5000 })
const ForumApp = (await import('@/pages/forum/ForumApp')).default

function Probe() {
  const l = useLocation()
  return <p data-testid="loc">{`${l.pathname}${l.search}`}</p>
}
const renderSubmit = (path = '/forum/submit') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Probe />
      <Routes><Route path="/forum/*" element={<ForumApp />} /></Routes>
    </MemoryRouter>
  )

const fill = async ({ title = 'Why I like TCS', body = 'Solid **numbers** this quarter.' } = {}) => {
  await screen.findByLabelText('Title')
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: title } })
  fireEvent.change(screen.getByLabelText('Community'), { target: { value: 'c1' } })
  fireEvent.change(screen.getByLabelText('Your post'), { target: { value: body } })
}

beforeEach(() => {
  forumQueryClient.clear()
  resetForumApi(api)
  upload.mockReset()
  api.communities.mockResolvedValue({ items: [makeCommunity()], next_cursor: null })
})

describe('composer', () => {
  test('publishing with nothing filled shows field errors and sends nothing', async () => {
    renderSubmit()
    await screen.findByLabelText('Title')
    await screen.findByRole('option', { name: 'Indian Market' })
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    expect(await screen.findByText('Title must be at least 3 characters.')).toBeInTheDocument()
    expect(screen.getByText('Choose a community.')).toBeInTheDocument()
    expect(screen.getByText('Write your post before publishing.')).toBeInTheDocument()
    expect(api.createPost).not.toHaveBeenCalled()
  })

  test('publish sends the contract payload and opens the post', async () => {
    api.createPost.mockResolvedValue({ id: 'p9', slug: 'why-i-like-tcs', url: '/forum/post/why-i-like-tcs', status: 'published' })
    renderSubmit()
    await screen.findByRole('option', { name: 'Indian Market' })
    await fill()
    fireEvent.change(screen.getByLabelText('Post type'), { target: { value: 'stock_analysis' } })
    fireEvent.click(screen.getByRole('button', { name: 'Pick TCS' }))
    fireEvent.change(screen.getByLabelText(/^Tags/), { target: { value: '#Nifty, IPO' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0])
    fireEvent.change(screen.getByLabelText(/Reference links/), { target: { value: 'https://example.com/a' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[1])
    fireEvent.click(screen.getByLabelText('My followers only'))
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    await waitFor(() => expect(api.createPost).toHaveBeenCalled())
    expect(api.createPost.mock.calls[0][0]).toEqual({
      community_id: 'c1', title: 'Why I like TCS', body: 'Solid **numbers** this quarter.', post_type: 'stock_analysis',
      tags: ['nifty', 'ipo'], links: ['https://example.com/a'], attachments: [], visibility: 'followers', status: 'published',
      stock: { symbol: 'TCS', name: 'Tata Consultancy', exchange: 'NSE' },
    })
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('/forum/post/why-i-like-tcs'))
  })

  test('save draft only needs a title and community and sends status draft', async () => {
    api.createPost.mockResolvedValue({ id: 'p9', slug: 'd', status: 'draft' })
    renderSubmit()
    await screen.findByRole('option', { name: 'Indian Market' })
    await fill({ body: '' })
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.createPost).toHaveBeenCalled())
    expect(api.createPost.mock.calls[0][0]).toMatchObject({ status: 'draft', title: 'Why I like TCS', body: '' })
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('/forum/mine?status=draft'))
  })

  test('a pending result sends the author to their pending posts', async () => {
    api.createPost.mockResolvedValue({ id: 'p9', slug: 'x', status: 'pending' })
    renderSubmit()
    await screen.findByRole('option', { name: 'Indian Market' })
    await fill()
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('/forum/post/x'))
  })

  test('limits: at most 5 tags, only http(s) links', async () => {
    renderSubmit()
    await screen.findByLabelText('Title')
    fireEvent.change(screen.getByLabelText(/^Tags/), { target: { value: 'a b c d e f g' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0])
    expect(screen.getByRole('list', { name: 'Tags' }).children).toHaveLength(5)
    fireEvent.change(screen.getByLabelText(/Reference links/), { target: { value: 'javascript:alert(1)' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[1])
    expect(screen.getByText(/starting with http/)).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Reference links' })).not.toBeInTheDocument()
  })

  test('attachments: rejects oversize and wrong types; uploads valid files to the forum folder and sends keys', async () => {
    api.createPost.mockResolvedValue({ id: 'p9', slug: 's', url: '/forum/post/s', status: 'published' })
    upload.mockResolvedValue({ key: 'public/forum/a.png', url: '/files/view/public/forum/a.png' })
    renderSubmit()
    await screen.findByRole('option', { name: 'Indian Market' })
    const input = screen.getByLabelText('Attachments')
    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [big] } })
    const exe = new File(['x'], 'run.exe', { type: 'application/x-msdownload' })
    fireEvent.change(input, { target: { files: [exe] } })
    expect(upload).not.toHaveBeenCalled()
    const ok = new File(['x'], 'a.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [ok] } })
    await waitFor(() => expect(upload).toHaveBeenCalledWith({ file: ok, folder: 'forum', is_private: false }))
    expect(await screen.findByText('a.png')).toBeInTheDocument()
    await fill()
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    await waitFor(() => expect(api.createPost).toHaveBeenCalled())
    expect(api.createPost.mock.calls[0][0].attachments).toEqual(['public/forum/a.png'])
  })

  test('PDFs are uploaded as private', async () => {
    upload.mockResolvedValue({ key: 'private/u1/forum/r.pdf', url: '/files/view/private/u1/forum/r.pdf' })
    renderSubmit()
    await screen.findByLabelText('Attachments')
    const pdf = new File(['x'], 'r.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText('Attachments'), { target: { files: [pdf] } })
    await waitFor(() => expect(upload).toHaveBeenCalledWith({ file: pdf, folder: 'forum', is_private: true }))
  })

  test('the markdown toolbar wraps the selection', async () => {
    renderSubmit()
    const body = await screen.findByLabelText('Your post')
    fireEvent.change(body, { target: { value: 'hello' } })
    body.setSelectionRange(0, 5)
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }))
    await waitFor(() => expect(screen.getByLabelText('Your post')).toHaveValue('**hello**'))
  })

  test('preview renders safely: HTML in the body is not interpreted', async () => {
    renderSubmit()
    fireEvent.change(await screen.findByLabelText('Your post'), { target: { value: '<img src=x onerror=alert(1)> **ok**' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
    expect(document.querySelector('img[src="x"]')).toBeNull()
    expect(screen.getByText(/<img src=x/)).toBeInTheDocument()
  })
})
