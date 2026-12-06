import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { AlertTriangle, BadgeCheck, Inbox, Loader2, Wrench } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { forumErrorInfo } from '@/lib/forumApi';
import { cn } from '@/lib/utils';

export function AuthorAvatar({ author, className }) {
  const name = author?.display_name || author?.handle || '?';
  return (
    <Avatar className={cn('h-9 w-9', className)}>
      {author?.avatar_url ? <AvatarImage src={author.avatar_url} alt="" /> : null}
      <AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary">{name.charAt(0).toUpperCase()}</AvatarFallback>
    </Avatar>
  );
}
AuthorAvatar.propTypes = { author: PropTypes.object, className: PropTypes.string };

export function VerifiedTick({ className }) {
  return <BadgeCheck className={cn('h-4 w-4 shrink-0 text-primary', className)} role="img" aria-label="Verified" />;
}
VerifiedTick.propTypes = { className: PropTypes.string };

/** Name + verified tick, linking to the profile. */
export function AuthorName({ author, className }) {
  if (!author) return <span className="text-sm text-muted-foreground">[deleted]</span>;
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1', className)}>
      <Link to={`/forum/u/${encodeURIComponent(author.handle)}`} className="truncate text-sm font-semibold text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm">
        {author.display_name || author.handle}
      </Link>
      {author.verified && <VerifiedTick />}
    </span>
  );
}
AuthorName.propTypes = { author: PropTypes.object, className: PropTypes.string };

export function ChipLink({ to, children, tone = 'muted', ...rest }) {
  const tones = {
    muted: 'bg-surface-2 text-muted-foreground hover:text-foreground',
    primary: 'bg-premium-muted text-primary hover:bg-primary/15',
    buy: 'bg-buy-muted text-buy-muted-foreground',
    sell: 'bg-sell-muted text-sell-muted-foreground',
  };
  const cls = cn('inline-flex max-w-full items-center gap-1 truncate rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', tones[tone]);
  return to ? <Link to={to} className={cls} {...rest}>{children}</Link> : <span className={cls} {...rest}>{children}</span>;
}
ChipLink.propTypes = { to: PropTypes.string, children: PropTypes.node, tone: PropTypes.string };

export function PostSkeleton() {
  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4" aria-hidden="true">
      <div className="flex items-center gap-3">
        <Skeleton className="h-9 w-9 rounded-full" />
        <div className="space-y-1.5"><Skeleton className="h-3 w-32" /><Skeleton className="h-3 w-48" /></div>
      </div>
      <Skeleton className="h-5 w-3/4" />
      <Skeleton className="h-3 w-full" />
      <Skeleton className="h-3 w-5/6" />
      <Skeleton className="h-8 w-56" />
    </div>
  );
}

export function ListSkeleton({ count = 3, label = 'Loading posts' }) {
  return (
    <div className="space-y-3" role="status" aria-label={label}>
      {Array.from({ length: count }, (_, i) => <PostSkeleton key={i} />)}
    </div>
  );
}
ListSkeleton.propTypes = { count: PropTypes.number, label: PropTypes.string };

/** Error state for any forum query: setup, rate limit, 403/404 and generic. */
export function QueryError({ error, onRetry, className }) {
  const info = forumErrorInfo(error);
  const Icon = info.kind === 'setup' ? Wrench : AlertTriangle;
  return (
    <div role="alert" className={cn('flex flex-col items-center gap-3 rounded-xl border border-border bg-card p-8 text-center', className)}>
      <Icon className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
      <div>
        <p className="font-semibold text-foreground">
          {info.kind === 'setup' ? 'The forum is being set up' : info.kind === 'notfound' ? 'Not found' : info.kind === 'forbidden' ? 'Not available' : 'Something went wrong'}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">{info.message}</p>
      </div>
      {onRetry && info.kind !== 'notfound' && info.kind !== 'forbidden' && (
        <Button variant="outline" size="sm" onClick={onRetry}>Try again</Button>
      )}
    </div>
  );
}
QueryError.propTypes = { error: PropTypes.object, onRetry: PropTypes.func, className: PropTypes.string };

export function EmptyPanel({ icon: Icon = Inbox, title, children, action }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-card/50 px-6 py-10 text-center">
      <Icon className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
      <p className="font-semibold text-foreground">{title}</p>
      {children && <p className="max-w-sm text-sm text-muted-foreground">{children}</p>}
      {action}
    </div>
  );
}
EmptyPanel.propTypes = { icon: PropTypes.elementType, title: PropTypes.string.isRequired, children: PropTypes.node, action: PropTypes.node };

export function Spinner({ label = 'Loading' }) {
  return <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" role="status" aria-label={label} />;
}
Spinner.propTypes = { label: PropTypes.string };
