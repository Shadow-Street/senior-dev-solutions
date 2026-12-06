import PropTypes from 'prop-types';
import { Button } from '@/components/ui/button';
import { useForumAuth } from './forumAuth';
import { useMembership } from './useForumData';

export default function JoinButton({ community, size = 'sm' }) {
  const { requireAuth } = useForumAuth();
  const membership = useMembership();
  const member = Boolean(community.viewer?.is_member);
  const banned = Boolean(community.viewer?.is_banned);
  const toggle = () => {
    if (!requireAuth('Sign in to join communities.')) return;
    membership.mutate({ community, member: !member });
  };
  return (
    <Button
      type="button" size={size} variant={member ? 'outline' : 'default'} onClick={toggle}
      disabled={banned || membership.isPending} aria-pressed={member}
      aria-label={`${member ? 'Leave' : 'Join'} ${community.name}`}
    >
      {banned ? 'Banned' : member ? 'Joined' : 'Join'}
    </Button>
  );
}
JoinButton.propTypes = { community: PropTypes.object.isRequired, size: PropTypes.string };
