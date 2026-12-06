import PropTypes from 'prop-types';
import { Link, useSearchParams } from 'react-router-dom';
import { Clock, Flame, MessageSquare, Trophy, TrendingUp } from 'lucide-react';
import { FilterPill, ForumSearchBox, ForumTitle, SortChips } from '@/components/forum/ForumHeader';
import PostFeed from '@/components/forum/PostFeed';
import { useFeed } from '@/components/forum/useForumData';
import { canonicalFor, useDocumentMeta } from '@/lib/useDocumentMeta';

const MODES = {
  hot: { api: { sort: 'hot' }, path: '/forum', title: 'Social Forum | Protocall' },
  trending: { api: { sort: 'top', t: 'day' }, path: '/forum/trending', title: 'Trending posts | Protocall Social Forum' },
  new: { api: { sort: 'new' }, path: '/forum/new', title: 'New posts | Protocall Social Forum' },
  top: { api: { sort: 'top' }, path: '/forum/top', title: 'Top posts | Protocall Social Forum' },
};
const TIMES = [['day', 'Today'], ['week', 'This week'], ['month', 'This month'], ['year', 'This year'], ['all', 'All time']];
const DESCRIPTION = "Where India's investors think out loud. Read stock analysis, market opinions and trading ideas from the Protocall community.";

const FEED_SORTS = [
  { key: 'hot', label: 'Hot', to: '/forum', icon: Flame },
  { key: 'trending', label: 'Trending', to: '/forum/trending', icon: TrendingUp },
  { key: 'new', label: 'New', to: '/forum/new', icon: Clock },
  { key: 'top', label: 'Top', to: '/forum/top', icon: Trophy },
  { key: 'discussed', label: 'Most Discussed', to: '/forum?sort=discussed', icon: MessageSquare },
];

/** /forum, /forum/trending, /forum/new, /forum/top (+ ?sort=discussed, ?stock, ?tag, ?type). */
export default function FeedPage({ mode = 'hot' }) {
  const [params, setParams] = useSearchParams();
  const discussed = mode === 'hot' && params.get('sort') === 'discussed';
  const current = discussed ? 'discussed' : mode;
  const base = discussed ? { sort: 'discussed' } : MODES[mode].api;
  const t = mode === 'top' ? (TIMES.some(([v]) => v === params.get('t')) ? params.get('t') : 'week') : base.t;
  const stock = params.get('stock') || undefined;
  const tag = params.get('tag') || undefined;
  const type = params.get('type') || undefined;
  const query = useFeed('all', { ...base, t, stock, tag, type });

  const filtered = Boolean(stock || tag || type);
  useDocumentMeta({
    title: stock ? `${stock} discussions | Protocall Social Forum` : tag ? `#${tag} | Protocall Social Forum` : MODES[mode].title,
    description: DESCRIPTION,
    canonical: canonicalFor(filtered ? '/forum' : discussed ? '/forum' : MODES[mode].path),
  });

  return (
    <>
      <ForumTitle />
      <ForumSearchBox />
      <SortChips items={FEED_SORTS} current={current} />
      {mode === 'top' && (
        <div className="flex items-center gap-2 text-sm">
          <label htmlFor="forum-top-range" className="text-muted-foreground">Time range</label>
          <select id="forum-top-range" value={t} onChange={(e) => { const next = new URLSearchParams(params); next.set('t', e.target.value); setParams(next, { replace: true }); }}
            className="h-8 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {TIMES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
      )}
      {filtered && (
        <div className="flex flex-wrap items-center gap-2" aria-label="Active filters">
          {stock && <FilterPill label={`Stock: ${stock}`} to={MODES[mode].path} />}
          {tag && <FilterPill label={`#${tag}`} to={MODES[mode].path} />}
          {type && <FilterPill label={`Type: ${type}`} to={MODES[mode].path} />}
        </div>
      )}
      <PostFeed
        query={query}
        emptyTitle={filtered ? 'No posts match these filters' : 'No posts yet'}
        emptyText={filtered ? 'Try clearing a filter, or start the conversation yourself.' : 'Be the first to share an opinion with the community.'}
        emptyAction={<Link to="/forum/submit" className="text-sm font-medium text-primary hover:underline">Create a post</Link>}
      />
    </>
  );
}
FeedPage.propTypes = { mode: PropTypes.oneOf(['hot', 'trending', 'new', 'top']) };
