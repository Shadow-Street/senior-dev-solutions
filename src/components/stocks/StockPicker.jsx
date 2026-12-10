import { X } from 'lucide-react';
import PropTypes from 'prop-types';
import { Button } from '@/components/ui/button';
import StockSearch from './StockSearch';

/**
 * Pick a stock from the master list instead of typing a symbol. `value` is the
 * canonical symbol (e.g. RELIANCE.NS); onChange receives { symbol, name } on
 * selection and { symbol: '', name: '' } on clear.
 */
export default function StockPicker({ id, value, name, onChange, placeholder = 'Search by company or symbol' }) {
  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-2" data-testid={`${id}-selected`}>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-foreground">{value}</p>
          {name && <p className="truncate text-xs text-muted-foreground">{name}</p>}
        </div>
        <Button type="button" variant="ghost" size="icon" aria-label={`Clear stock ${value}`} onClick={() => onChange({ symbol: '', name: '' })}>
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    );
  }
  return (
    <StockSearch
      id={id}
      placeholder={placeholder}
      withPrices={false}
      onStockSelect={(s) => onChange({ symbol: s.symbol, name: s.name || s.company_name || '' })}
    />
  );
}

StockPicker.propTypes = {
  id: PropTypes.string.isRequired,
  value: PropTypes.string,
  name: PropTypes.string,
  onChange: PropTypes.func.isRequired,
  placeholder: PropTypes.string,
};
