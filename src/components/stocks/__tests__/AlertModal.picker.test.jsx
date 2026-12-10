import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'

globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../LiveStockAPI', () => ({ stockAPI: { searchStocks: vi.fn().mockResolvedValue([{ symbol: 'INFY.NS', name: 'Infosys', exchange: 'NSE' }]), getStockPrice: vi.fn() } }))
vi.mock('@/api/entities', () => ({
  AlertSetting: { filter: vi.fn().mockResolvedValue([]) },
  NotificationSetting: { filter: vi.fn().mockResolvedValue([]) },
}))

import { AlertSetting } from '@/api/entities'
import AlertModal from '../AlertModal'

describe('AlertModal stock picker', () => {
  it('searches the stock master (not the removed company_name column) and loads settings for the picked symbol', async () => {
    render(<MemoryRouter><AlertModal stock={null} user={{ id: 'u1' }} isPremium open onClose={() => {}} onSave={() => {}} /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText('Search for a stock'), { target: { value: 'infy' } })
    fireEvent.click(await screen.findByRole('button', { name: /INFY\.NS/ }))
    await waitFor(() => expect(AlertSetting.filter).toHaveBeenCalledWith({ user_id: 'u1', stock_symbol: 'INFY.NS' }, '', 1))
    expect(await screen.findByText(/Stock Alerts for INFY\.NS/)).toBeInTheDocument()
  })
})
