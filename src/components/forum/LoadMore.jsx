import { useEffect, useRef } from 'react';
import PropTypes from 'prop-types';
import { Button } from '@/components/ui/button';
import { Spinner } from './ForumBits';

export default function LoadMore({ hasNextPage, isFetchingNextPage, fetchNextPage, error }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !hasNextPage || isFetchingNextPage || error || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) fetchNextPage();
    }, { rootMargin: '400px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, error]);

  if (!hasNextPage) return null;
  return (
    <div ref={ref} className="flex justify-center py-4">
      <Button variant="outline" size="sm" onClick={() => fetchNextPage()} disabled={isFetchingNextPage}>
        {isFetchingNextPage ? <><Spinner label="Loading more" /><span className="ml-2">Loading…</span></> : 'Load more'}
      </Button>
    </div>
  );
}
LoadMore.propTypes = {
  hasNextPage: PropTypes.bool, isFetchingNextPage: PropTypes.bool, fetchNextPage: PropTypes.func.isRequired, error: PropTypes.any,
};
