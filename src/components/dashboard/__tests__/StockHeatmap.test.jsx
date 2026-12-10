import { render, screen } from '@testing-library/react'
import StockHeatmap from '../StockHeatmap'

// Shape GET /api/polls returns: options + vote_counts; the named buy_/sell_/hold_votes stay 0.
const poll = (vote_counts, over = {}) => ({
  poll_type: 'buy_sell_hold', stock_symbol: 'RELIANCE', options: ['Buy', 'Sell', 'Hold'],
  vote_counts, buy_votes: 0, sell_votes: 0, hold_votes: 0, ...over,
})

// Live bug (2026-12-10): the card always showed 20 hard-coded stocks with invented vote counts.
test('with no votes it shows an empty state, not sample stocks', () => {
  render(<StockHeatmap polls={[poll([0, 0, 0])]} />)
  expect(screen.getByText(/No votes yet/)).toBeInTheDocument()
  expect(screen.queryByText('TCS')).not.toBeInTheDocument()
})

test('renders nothing while loading', () => {
  const { container } = render(<StockHeatmap polls={null} />)
  expect(container).toBeEmptyDOMElement()
})

test('buy share is aggregated per symbol from real vote counts', () => {
  render(
    <StockHeatmap
      polls={[
        poll([3, 1, 0]),
        poll([0, 0, 4], { stock_symbol: 'reliance' }), // same symbol: 3 of 8
        poll([1, 0, 0], { stock_symbol: 'TCS', poll_type: null, options: [] }), // chat poll, default Buy/Sell/Hold
        poll([9, 1, 0], { stock_symbol: 'INFY', poll_type: 'sentiment', options: ['Bullish', 'Neutral', 'Bearish'] }),
        poll([5, 0, 0], { stock_symbol: null }),
      ]}
    />,
  )
  expect(screen.getByTitle('RELIANCE - 38% buy votes')).toBeInTheDocument()
  expect(screen.getByTitle('TCS - 100% buy votes')).toBeInTheDocument()
  expect(screen.queryByText('INFY')).not.toBeInTheDocument()
  expect(screen.queryByText(/No votes yet/)).not.toBeInTheDocument()
})
