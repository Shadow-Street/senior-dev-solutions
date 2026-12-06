import PropTypes from 'prop-types';
import { UserCheck, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useForumAuth } from './forumAuth';
import { useFollow, useFollowState } from './useForumData';

/**
 * Follow toggle for an Author. Initial state comes from the profile
 * (`following`), the post's `viewer.following_author` if the API sends it, or
 * what this session has already changed.
 */
export default function FollowButton({ author, following: initial, size = 'sm', className }) {
  const { user, requireAuth } = useForumAuth();
  const state = useFollowState();
  const follow = useFollow();
  if (!author?.handle) return null;
  if (user && user.id === author.id) return null;
  const following = state[author.handle] ?? initial ?? false;
  const toggle = () => {
    if (!requireAuth('Sign in to follow investors and see their posts in your feed.')) return;
    follow.mutate({ handle: author.handle, following: !following });
  };
  return (
    <Button
      type="button" size={size} variant={following ? 'outline' : 'default'} onClick={toggle}
      aria-pressed={following} aria-label={`${following ? 'Unfollow' : 'Follow'} ${author.display_name || author.handle}`}
      className={className}
    >
      {following ? <UserCheck className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> : <UserPlus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />}
      {following ? 'Following' : 'Follow'}
    </Button>
  );
}
FollowButton.propTypes = { author: PropTypes.object, following: PropTypes.bool, size: PropTypes.string, className: PropTypes.string };
