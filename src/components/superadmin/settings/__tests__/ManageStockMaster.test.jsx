import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { vi } from 'vitest'

const api = vi.hoisted(() => ({ status: vi.fn(), sync: vi.fn(), search: vi.fn(), update: vi.fn() }))
vi.mock('@/lib/apiClient', () => ({ stockMasterApi: api }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import ManageStockMaster from '../ManageStockMaster'

const status = { total: 5000, active: 4900, inactive: 100, nse: 2400, bse: 2500, indices: 100, last_sync: { finished_at: '2026-12-08T01:00:00Z', status: 'success' }, running: false, redis: 'down' }
const stock = { symbol: 'RELIANCE.NS', name: 'Reliance Industries', exchange: 'NSE', sector: '', industry: '', isin: '' }

describe('ManageStockMaster', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.status.mockResolvedValue(status)
    api.search.mockResolvedValue({ items: [stock], source: 'db' })
  })

  it('shows totals, last sync and Redis state', async () => {
    render(<ManageStockMaster />)
    expect(await screen.findByText('5000')).toBeInTheDocument()
    expect(screen.getByText(/Last sync:.*\(success\)/)).toBeInTheDocument()
    expect(screen.getByText(/Redis: Unavailable/)).toBeInTheDocument()
  })

  it('shows an error state with retry when status fails', async () => {
    api.status.mockRejectedValueOnce(new Error('x'))
    render(<ManageStockMaster />)
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('5000')).toBeInTheDocument()
  })

  it('Sync now starts a sync; 409 SYNC_RUNNING is reported, not an error', async () => {
    api.sync.mockResolvedValueOnce({ started: true })
    render(<ManageStockMaster />)
    fireEvent.click(await screen.findByRole('button', { name: 'Sync now' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(await screen.findByRole('button', { name: /Sync running/ })).toBeDisabled()
  })

  it('409 SYNC_RUNNING shows an info toast', async () => {
    api.sync.mockRejectedValueOnce({ response: { status: 409, data: { code: 'SYNC_RUNNING', error: 'running' } } })
    render(<ManageStockMaster />)
    fireEvent.click(await screen.findByRole('button', { name: 'Sync now' }))
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith('A sync is already running.'))
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('searches and edits sector, industry and ISIN inline', async () => {
    api.update.mockResolvedValue({ ...stock, sector: 'Energy', isin: 'INE002A01018' })
    render(<ManageStockMaster />)
    fireEvent.change(screen.getByLabelText('Find a stock to correct'), { target: { value: 'reli' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Edit RELIANCE.NS' }))
    fireEvent.change(screen.getByLabelText('Sector for RELIANCE.NS'), { target: { value: 'Energy' } })
    fireEvent.change(screen.getByLabelText('ISIN for RELIANCE.NS'), { target: { value: 'bad' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save RELIANCE.NS' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/ISIN must be 12/)
    expect(api.update).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('ISIN for RELIANCE.NS'), { target: { value: 'ine002a01018' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save RELIANCE.NS' }))
    await waitFor(() => expect(api.update).toHaveBeenCalledWith('RELIANCE.NS', { sector: 'Energy', isin: 'INE002A01018' }))
    expect(await screen.findByText('Energy')).toBeInTheDocument()
  })
})
