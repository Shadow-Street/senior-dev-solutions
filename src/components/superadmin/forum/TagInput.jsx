import { useId, useState } from 'react';
import PropTypes from 'prop-types';
import { X } from 'lucide-react';
import { Input } from '@/components/ui/input';

/**
 * Chips + text box. Enter or comma adds, Backspace on an empty box removes the
 * last one. `normalise(raw)` returns the stored value or null to reject it, and
 * `validate(value)` an error message or null.
 */
export default function TagInput({ id, label, value, onChange, normalise = (s) => s.trim().toLowerCase(), validate, max = 200, placeholder }) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState(null);
  const errId = useId();

  const add = (raw) => {
    const next = normalise(raw);
    if (!next) { setDraft(''); return; }
    const problem = validate?.(next) || (value.length >= max ? `At most ${max} entries` : null);
    if (problem) { setError(problem); return; }
    setError(null);
    if (!value.includes(next)) onChange([...value, next]);
    setDraft('');
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      add(draft);
    } else if (e.key === 'Backspace' && !draft && value.length) {
      onChange(value.slice(0, -1));
    }
  };

  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={`${label} list`}>
          {value.map((v) => (
            <li key={v} className="inline-flex items-center gap-1 rounded-full bg-surface-2 py-0.5 pl-2.5 pr-1 text-xs font-medium">
              {v}
              <button type="button" onClick={() => onChange(value.filter((x) => x !== v))} aria-label={`Remove ${v}`}
                className="rounded-full p-0.5 hover:bg-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Input id={id} value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKeyDown}
        onBlur={() => { if (draft.trim()) add(draft); }} aria-invalid={Boolean(error)} aria-describedby={error ? errId : undefined} />
      {error && <p id={errId} className="text-xs text-sell-muted-foreground" role="alert">{error}</p>}
    </div>
  );
}
TagInput.propTypes = {
  id: PropTypes.string.isRequired, label: PropTypes.string.isRequired, value: PropTypes.arrayOf(PropTypes.string).isRequired,
  onChange: PropTypes.func.isRequired, normalise: PropTypes.func, validate: PropTypes.func, max: PropTypes.number, placeholder: PropTypes.string,
};
