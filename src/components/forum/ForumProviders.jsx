import { useCallback, useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { Link, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { MessagesSquare } from 'lucide-react';
import { useAuth } from '@/components/context/AuthContext';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { forumErrorInfo } from '@/lib/forumApi';
import { authUrl, pathOf } from '@/lib/safeNext';
import { ForumAuthContext } from './forumAuth';
import ReportDialog from './ReportDialog';

/**
 * Provides the forum session context and the guest sign-in prompt.
 * Login and Register links carry the current path + hash as a validated
 * `?next=`, so the member returns to the exact post after signing in.
 */
export default function ForumProviders({ children }) {
  const { user } = useAuth();
  const location = useLocation();
  const [prompt, setPrompt] = useState(null);
  const [reportTarget, setReportTarget] = useState(null);

  const requireAuth = useCallback((message) => {
    if (user) return true;
    setPrompt({ message: message || 'Sign in to vote, comment, follow and share your own views.' });
    return false;
  }, [user]);

  const notifyError = useCallback((error) => {
    const info = forumErrorInfo(error);
    if (info.kind === 'auth') setPrompt({ message: 'Your session has ended. Sign in again to continue.' });
    else toast.error(info.message);
  }, []);

  const openReport = useCallback((target) => {
    if (!requireAuth('Sign in to report content to the moderators.')) return;
    setReportTarget(target);
  }, [requireAuth]);

  const value = useMemo(
    () => ({ user: user || null, isAuthed: Boolean(user), requireAuth, notifyError, openReport }),
    [user, requireAuth, notifyError, openReport]
  );
  const next = pathOf(location);

  return (
    <ForumAuthContext.Provider value={value}>
      {children}
      <ReportDialog target={reportTarget} onClose={() => setReportTarget(null)} />
      <Dialog open={Boolean(prompt)} onOpenChange={(open) => { if (!open) setPrompt(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MessagesSquare className="h-5 w-5 text-primary" aria-hidden="true" />
              Sign in to join the discussion
            </DialogTitle>
            <DialogDescription>{prompt?.message}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button asChild variant="outline">
              <Link to={authUrl('/register', next)}>Create account</Link>
            </Button>
            <Button asChild>
              <Link to={authUrl('/login', next)}>Sign in</Link>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ForumAuthContext.Provider>
  );
}
ForumProviders.propTypes = { children: PropTypes.node };
