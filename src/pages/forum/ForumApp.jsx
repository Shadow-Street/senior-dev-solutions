import { useRef } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { useAuth } from '@/components/context/AuthContext';
import ForumProviders from '@/components/forum/ForumProviders';
import PublicShell from '@/components/forum/PublicShell';
import { forumQueryClient } from '@/components/forum/useForumData';
import Layout from '@/pages/Layout';
import ForumRoutes from './ForumRoutes';

/**
 * Root of /forum/*. Public by design: guests can read everything the API
 * returns to them. The same pages render in the dashboard shell for signed-in
 * members and in a public shell for visitors; interactions are gated by the
 * server, and by the sign-in prompt on the client.
 */
export default function ForumApp() {
  const { user, loading } = useAuth();
  // The query cache is module-level and its keys do not name the viewer, so a
  // different account (or a login after browsing as a guest) must never see
  // the previous viewer's drafts, saved posts, votes or follows. Cleared
  // during render, before any child of the new identity can read it.
  const viewerRef = useRef(undefined);
  if (!loading) {
    const viewer = user?.id ?? null;
    if (viewerRef.current !== undefined && viewerRef.current !== viewer) forumQueryClient.clear();
    viewerRef.current = viewer;
  }
  let content;
  if (loading) {
    content = (
      <div className="flex min-h-[50vh] items-center justify-center" role="status" aria-label="Loading">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-border border-t-primary motion-reduce:animate-none" />
      </div>
    );
  } else if (user) {
    content = <Layout currentPageName="SocialForum"><ForumRoutes /></Layout>;
  } else {
    content = <PublicShell><ForumRoutes /></PublicShell>;
  }
  return (
    <QueryClientProvider client={forumQueryClient}>
      {/* Re-keyed per viewer so every observer re-subscribes to the cleared cache. */}
      <ForumProviders key={viewerRef.current ?? 'guest'}>{content}</ForumProviders>
    </QueryClientProvider>
  );
}
