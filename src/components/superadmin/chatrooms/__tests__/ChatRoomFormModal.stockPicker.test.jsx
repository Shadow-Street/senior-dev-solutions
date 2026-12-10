import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
Element.prototype.scrollIntoView = vi.fn();
Element.prototype.hasPointerCapture = vi.fn();
Element.prototype.releasePointerCapture = vi.fn();

vi.mock('@/components/stocks/LiveStockAPI', () => ({ stockAPI: { searchStocks: vi.fn().mockResolvedValue([{ symbol: 'TCS.NS', name: 'Tata Consultancy', exchange: 'NSE' }]), getStockPrice: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/api/entities', () => ({ Poll: {} }));
vi.mock('../../../polls/CreatePollModal', () => ({ default: () => null }));

import ChatRoomFormModal from '../ChatRoomFormModal';

describe('ChatRoomFormModal stock picker', () => {
  it('saves the canonical symbol chosen from the master list', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<ChatRoomFormModal open onClose={() => {}} onSave={onSave} />);
    fireEvent.click(screen.getByRole('combobox', { name: /room type/i }));
    fireEvent.click(await screen.findByRole('option', { name: /stock/i }));
    fireEvent.change(screen.getByLabelText(/Stock symbol/), { target: { value: 'tcs' } });
    fireEvent.click(await screen.findByRole('button', { name: /TCS\.NS/ }));
    expect(screen.getByTestId('stock_symbol-selected')).toHaveTextContent('TCS.NS');
    fireEvent.click(screen.getByRole('button', { name: /^(Create|Save)/ }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0][0]).toMatchObject({ stock_symbol: 'TCS.NS' });
  });
});
