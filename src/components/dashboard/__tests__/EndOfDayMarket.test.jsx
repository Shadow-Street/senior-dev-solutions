import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { vi } from 'vitest'

const stockAPI = vi.hoisted(() => ({ getCandles: vi.fn(), getMarketData: vi.fn(), getMarketStatus: () => ({ isOpen: true }) }))
vi.mock('@/components/stocks/LiveStockAPI', () => ({ stockAPI, default: stockAPI }))
vi.mock('../../stocks/LiveStockAPI', () => ({ stockAPI, default: stockAPI }))
// ResponsiveContainer needs a measured parent; the end-of-day branch never renders the chart anyway.
vi.mock('recharts', async (orig) => ({ ...(await orig()), ResponsiveContainer: 'div' }))

const { default: MarketOverviewPanel } = await import('../MarketOverviewPanel')
const { default: LiveStockTicker } = await import('../../stocks/LiveStockTicker')

const EOD = { provider: 'IndianAPI', delayed: true, snapshot_at: '2026-12-08T10:40:54Z' }

describe('end-of-day (IndianAPI) market data', () => {
  beforeEach(() => { stockAPI.getCandles.mockReset(); stockAPI.getMarketData.mockReset() })

  it('overview: shows the latest stored stocks per exchange, the as-of date behind an info icon, no SPY chart', async () => {
    const mostActive = {
      NSE: [
        { symbol: 'IDEA.NS', name: 'Vodafone Idea', current_price: 11.83, change_percent: 1.63, volume: 374117037 },
        { symbol: 'TATASTEEL.NS', name: 'Tata Steel', current_price: 163.02, change_percent: -1.65, volume: 1000 },
        { symbol: 'TMPV.NS', name: 'Tata Motors', current_price: 269.1, change_percent: 3.45, volume: 500 },
      ],
      BSE: [{ symbol: 'YESBANK.BO', name: 'Yes Bank', current_price: 17.77, change_percent: -0.62, volume: 9 }],
    }
    render(<MarketOverviewPanel indices={[]} meta={EOD} mostActive={mostActive} />)
    expect(screen.getByRole('button', { name: /Prices as of 8 Dec 2026/ })).toBeInTheDocument()
    expect(screen.queryByText(/End-of-day prices as of/)).not.toBeInTheDocument()
    expect(screen.getByText('NSE most active · % change')).toBeInTheDocument()
    expect(screen.getByText('Most traded').nextSibling).toHaveTextContent('IDEA.NS')
    expect(screen.getByText('Top gainer').nextSibling).toHaveTextContent('TMPV.NS')
    expect(screen.getByText('Top loser').nextSibling).toHaveTextContent('TATASTEEL.NS')
    expect(screen.queryByRole('button', { name: '1D' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'BSE' }))
    expect(screen.getByText('BSE most active · % change')).toBeInTheDocument()
    expect(screen.getByText('Most traded').nextSibling).toHaveTextContent('YESBANK.BO')
    expect(stockAPI.getCandles).not.toHaveBeenCalled()
  })

  it('overview: live data still loads the index chart', async () => {
    stockAPI.getCandles.mockResolvedValue([])
    render(<MarketOverviewPanel indices={[{ symbol: '^NSEI', label: 'NIFTY 50', current_price: 1, change_percent: 0 }]} meta={{ provider: 'DhanProvider' }} />)
    await waitFor(() => expect(screen.getByText(/No chart data for/)).toBeInTheDocument())
    expect(stockAPI.getCandles).toHaveBeenCalledWith('^NSEI', expect.anything(), undefined)
  })

  it('ticker: labels end-of-day data and survives a missing change', async () => {
    stockAPI.getMarketData.mockResolvedValue({
      stocks: [{ symbol: 'IDEA.NS', current_price: 11.83, change_percent: null }],
      meta: EOD,
    })
    render(<LiveStockTicker />)
    expect(await screen.findByText('End of day')).toBeInTheDocument()
    expect(screen.queryByText('Live')).not.toBeInTheDocument()
    expect(screen.getAllByText('IDEA.NS').length).toBeGreaterThan(0)
    expect(screen.getAllByText('+0.00%').length).toBeGreaterThan(0)
  })
})
