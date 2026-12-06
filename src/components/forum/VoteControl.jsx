import PropTypes from 'prop-types';
import { ArrowBigDown, ArrowBigUp } from 'lucide-react';
import { cn } from '@/lib/utils';
import { compact } from './forumFormat';
import { useForumAuth } from './forumAuth';
import { useVotePost } from './useForumData';

const BTN = 'inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

/** Upvote / score / downvote. Clicking the active arrow clears the vote. */
export default function VoteControl({ post, className }) {
  const { requireAuth } = useForumAuth();
  const vote = useVotePost();
  const current = post.viewer?.vote || 0;
  const cast = (dir) => {
    if (!requireAuth('Sign in to vote on posts.')) return;
    vote.mutate({ post, value: current === dir ? 0 : dir });
  };
  return (
    <div role="group" aria-label="Vote" className={cn('inline-flex items-center gap-0.5 rounded-full bg-surface-2 p-0.5', className)}>
      <button
        type="button" aria-label="Upvote" aria-pressed={current === 1} onClick={() => cast(1)}
        className={cn(BTN, current === 1 ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-premium-muted hover:text-primary')}
      >
        <ArrowBigUp className="h-5 w-5" aria-hidden="true" />
      </button>
      <span className="min-w-[2ch] px-1 text-center text-sm font-semibold tabular-nums text-foreground" aria-label={`Score ${post.score || 0}`}>
        {compact(post.score)}
      </span>
      <button
        type="button" aria-label="Downvote" aria-pressed={current === -1} onClick={() => cast(-1)}
        className={cn(BTN, current === -1 ? 'bg-sell text-sell-foreground' : 'text-muted-foreground hover:bg-sell-muted hover:text-sell-muted-foreground')}
      >
        <ArrowBigDown className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}
VoteControl.propTypes = { post: PropTypes.object.isRequired, className: PropTypes.string };
