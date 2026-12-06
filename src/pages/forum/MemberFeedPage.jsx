import PropTypes from 'prop-types';
import { Link, useSearchParams } from 'react-router-dom';
import { Bookmark, MessageCircle, PenSquare, UserCheck } from 'lucide-react';
import { ForumTitle, SortChips } from '@/components/forum/ForumHeader';
import PostFeed from '@/components/forum/PostFeed';
import { useFeed } from '@/components/forum/useForumData';
import { useDocumentMeta } from '@/lib/useDocumentMeta';

const KINDS = {
  saved: { title: 'Saved posts', tagline: 'Posts you bookmarked to read later.', empty: 'Nothing saved yet', text: 'Save posts you want to revisit and they will show up here.', icon: Bookmark },
  following: { title: 'Following', tagline: 'Posts from investors you follow.', empty: 'Your following feed is empty', text: 'Follow a few investors and their posts will show up here.', icon: UserCheck },
  mine: { title: 'My Posts', tagline: 'Everything you have written, including drafts.', empty: 'You have not posted yet', text: 'Share your first market opinion with the community.', icon: PenSquare },
  discussions: { title: 'My Discussions', tagline: 'Posts you have commented on.', empty: 'No discussions yet', text: 'Join a conversation and it will be listed here.', icon: MessageCircle },
};
const STATUSES = [
  { key: 'all', label: 'All', to: '/forum/mine' },
  { key: 'published', label: 'Published', to: '/forum/mine?status=published' },
  { key: 'draft', label: 'Drafts', to: '/forum/mine?status=draft' },
  { key: 'pending', label: 'Pending review', to: '/forum/mine?status=pending' },
];

/** /forum/saved, /following, /mine, /discussions. Guests are redirected by the route guard. */
export default function MemberFeedPage({ kind }) {
  const cfg = KINDS[kind];
  const [params] = useSearchParams();
  const status = kind === 'mine' && ['published', 'draft', 'pending'].includes(params.get('status')) ? params.get('status') : undefined;
  const query = useFeed(kind, { status });
  useDocumentMeta({ title: `${cfg.title} | Protocall Social Forum` });
  return (
    <>
      <ForumTitle title={cfg.title} tagline={cfg.tagline} />
      {kind === 'mine' && <SortChips items={STATUSES} current={status || 'all'} label="Filter by status" />}
      <PostFeed
        query={query} emptyTitle={cfg.empty} emptyText={cfg.text} emptyAction={<Link to="/forum" className="text-sm font-medium text-primary hover:underline">Browse the forum</Link>}
      />
    </>
  );
}
MemberFeedPage.propTypes = { kind: PropTypes.oneOf(Object.keys(KINDS)).isRequired };
