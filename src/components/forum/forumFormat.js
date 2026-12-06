import { formatDistanceToNowStrict } from 'date-fns';
import { toDate } from '@/lib/format';

/** "5 minutes ago"-style time; empty string for a missing/invalid date. */
export function relTime(value) {
  const d = toDate(value);
  if (!d) return '';
  return `${formatDistanceToNowStrict(d)} ago`;
}

/** 1200 -> "1.2k", 3400000 -> "3.4M". */
export const compact = (n) => {
  const v = Number(n) || 0;
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (Math.abs(v) >= 1_000) return `${(v / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(v);
};

/** "1 member", "2 members", "1.2k members". */
export const plural = (n, word, many = `${word}s`) => `${compact(n)} ${Number(n) === 1 ? word : many}`;
