import { lazy, Suspense } from 'react';
import PropTypes from 'prop-types';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import ForumLayout from '@/components/forum/ForumLayout';
import { ListSkeleton } from '@/components/forum/ForumBits';
import { useForumAuth } from '@/components/forum/forumAuth';
import { authUrl, pathOf } from '@/lib/safeNext';

const FeedPage = lazy(() => import('./FeedPage'));
const MemberFeedPage = lazy(() => import('./MemberFeedPage'));
const PostPage = lazy(() => import('./PostPage'));
const CommunitiesPage = lazy(() => import('./CommunitiesPage'));
const CommunityPage = lazy(() => import('./CommunityPage'));
const ProfilePage = lazy(() => import('./ProfilePage'));
const SearchPage = lazy(() => import('./SearchPage'));
const SubmitPage = lazy(() => import('./SubmitPage'));

/** Pages that need a session send guests to /login?next=<this page>. */
export function MemberOnly({ children }) {
  const { isAuthed } = useForumAuth();
  const location = useLocation();
  if (!isAuthed) return <Navigate to={authUrl('/login', pathOf(location))} replace />;
  return children;
}
MemberOnly.propTypes = { children: PropTypes.node };

function FrameRoute() {
  return (
    <ForumLayout>
      <Suspense fallback={<ListSkeleton count={2} />}><Outlet /></Suspense>
    </ForumLayout>
  );
}

/** All /forum/* pages. One canonical URL each; the shell is chosen by ForumApp. */
export default function ForumRoutes() {
  return (
    <Routes>
      <Route element={<FrameRoute />}>
        <Route index element={<FeedPage mode="hot" />} />
        <Route path="trending" element={<FeedPage mode="trending" />} />
        <Route path="new" element={<FeedPage mode="new" />} />
        <Route path="top" element={<FeedPage mode="top" />} />
        <Route path="communities" element={<CommunitiesPage />} />
        <Route path="community/:slug" element={<CommunityPage />} />
        <Route path="post/:slug" element={<PostPage />} />
        <Route path="u/:handle" element={<ProfilePage />} />
        <Route path="search" element={<SearchPage />} />
        <Route path="saved" element={<MemberOnly><MemberFeedPage kind="saved" /></MemberOnly>} />
        <Route path="following" element={<MemberOnly><MemberFeedPage kind="following" /></MemberOnly>} />
        <Route path="mine" element={<MemberOnly><MemberFeedPage kind="mine" /></MemberOnly>} />
        <Route path="discussions" element={<MemberOnly><MemberFeedPage kind="discussions" /></MemberOnly>} />
        <Route path="submit" element={<MemberOnly><SubmitPage /></MemberOnly>} />
        <Route path="*" element={<Navigate to="/forum" replace />} />
      </Route>
    </Routes>
  );
}
