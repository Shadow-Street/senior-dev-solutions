import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { Link, useNavigate } from 'react-router-dom';
import { PenSquare, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { useForumAuth } from './forumAuth';

export const TAGLINE = "Where India's investors think out loud.";

/** Search box that goes to /forum/search?q=. */
export function ForumSearchBox({ initial = '', className }) {
  const navigate = useNavigate();
  const [value, setValue] = useState(initial);
  useEffect(() => setValue(initial), [initial]);
  const submit = (e) => {
    e.preventDefault();
    const q = value.trim();
    if (q) navigate(`/forum/search?q=${encodeURIComponent(q)}`);
  };
  return (
    <form onSubmit={submit} role="search" className={cn('relative', className)}>
      <label htmlFor="forum-search" className="sr-only">Search posts, stocks or hashtags</label>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input id="forum-search" type="search" value={value} onChange={(e) => setValue(e.target.value)} placeholder="Search posts, stocks or hashtags" className="pl-9" maxLength={100} />
    </form>
  );
}
ForumSearchBox.propTypes = { initial: PropTypes.string, className: PropTypes.string };

/** Title block with the Create Post button (guests get the sign-in prompt). */
export function ForumTitle({ title = 'Social Forum', tagline = TAGLINE, community, heading: Heading = 'h1', children }) {
  const { requireAuth } = useForumAuth();
  const navigate = useNavigate();
  const create = () => {
    if (!requireAuth('Sign in to publish posts and join the conversation.')) return;
    navigate(community ? `/forum/submit?community=${encodeURIComponent(community)}` : '/forum/submit');
  };
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <Heading className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">{title}</Heading>
        {tagline && <p className="mt-1 text-sm text-muted-foreground">{tagline}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {children}
        <Button onClick={create}><PenSquare className="mr-2 h-4 w-4" aria-hidden="true" />Create Post</Button>
      </div>
    </div>
  );
}
ForumTitle.propTypes = { heading: PropTypes.string, title: PropTypes.string, tagline: PropTypes.string, community: PropTypes.string, children: PropTypes.node };

/** Horizontally scrollable sort chips (links, so each sort has its own URL). */
export function SortChips({ items, current, label = 'Sort posts' }) {
  return (
    <nav aria-label={label} className="-mx-1 overflow-x-auto px-1 pb-1">
      <ul className="flex w-max min-w-full gap-2">
        {items.map((s) => {
          const active = s.key === current;
          return (
            <li key={s.key}>
              <Link
                to={s.to} aria-current={active ? 'page' : undefined} replace={Boolean(s.replace)}
                className={cn(
                  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active ? 'border-primary bg-primary text-primary-foreground shadow-sm' : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground'
                )}
              >
                {s.icon && <s.icon className="h-3.5 w-3.5" aria-hidden="true" />}{s.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
SortChips.propTypes = { items: PropTypes.array.isRequired, current: PropTypes.string, label: PropTypes.string };

export function FilterPill({ label, to }) {
  return (
    <Link to={to} className="inline-flex items-center gap-1 rounded-full bg-premium-muted px-3 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Clear filter ${label}`}>
      {label}<X className="h-3 w-3" aria-hidden="true" />
    </Link>
  );
}
FilterPill.propTypes = { label: PropTypes.string.isRequired, to: PropTypes.string.isRequired };
