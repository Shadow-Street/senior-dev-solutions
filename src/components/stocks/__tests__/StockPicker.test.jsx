import { render, screen, fireEvent } from '@testing-library/react'
import { vi } from 'vitest'

vi.mock('../LiveStockAPI', () => ({ stockAPI: { searchStocks: vi.fn(), getStockPrice: vi.fn() } }))

import { stockAPI } from '../LiveStockAPI'
import StockPicker from '../StockPicker'

describe('StockPicker', () => {
  it('selecting a result reports the canonical symbol and name, without fetching quotes', async () => {
    stockAPI.searchStocks.mockResolvedValue([{ symbol: 'RELIANCE.NS', name: 'Reliance Industries', exchange: 'NSE', type: 'EQUITY' }])
    const onChange = vi.fn()
    render(<StockPicker id="sp" value="" onChange={onChange} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'reli' } })
    fireEvent.click(await screen.findByRole('button', { name: /RELIANCE\.NS/ }))
    expect(onChange).toHaveBeenCalledWith({ symbol: 'RELIANCE.NS', name: 'Reliance Industries' })
    expect(stockAPI.getStockPrice).not.toHaveBeenCalled()
  })

  it('shows the chosen stock and clears it', () => {
    const onChange = vi.fn()
    render(<StockPicker id="sp" value="TCS.NS" name="Tata Consultancy" onChange={onChange} />)
    expect(screen.getByText('Tata Consultancy')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear stock TCS.NS' }))
    expect(onChange).toHaveBeenCalledWith({ symbol: '', name: '' })
  })
})
