import PropTypes from 'prop-types';
import { Newspaper } from 'lucide-react';
import { EmptyPanel, ListSkeleton, QueryError } from './ForumBits';
import LoadMore from './LoadMore';
import PostCard from './PostCard';

/**
 * Renders any useFeed()/useUserList() result with all four states:
 * loading skeletons, error (with retry), empty, and the list with
 * infinite scroll + "Load more".
 */
export default function PostFeed({ query, emptyTitle = 'Nothing here yet', emptyText, emptyAction }) {
  const { items, isPending, isError, error, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  if (isPending) return <ListSkeleton />;
  if (isError && !items.length) return <QueryError error={error} onRetry={refetch} />;
  if (!items.length) return <EmptyPanel icon={Newspaper} title={emptyTitle} action={emptyAction}>{emptyText}</EmptyPanel>;
  return (
    <div className="space-y-3">
      <ul className="space-y-3" aria-label="Posts">
        {items.map((post) => <li key={post.id}><PostCard post={post} /></li>)}
      </ul>
      {isError && <QueryError error={error} onRetry={fetchNextPage} />}
      <LoadMore hasNextPage={Boolean(hasNextPage)} isFetchingNextPage={isFetchingNextPage} fetchNextPage={fetchNextPage} error={isError} />
    </div>
  );
}
PostFeed.propTypes = {
  query: PropTypes.object.isRequired, emptyTitle: PropTypes.string, emptyText: PropTypes.string, emptyAction: PropTypes.node,
};
