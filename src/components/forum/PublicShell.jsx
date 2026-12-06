import PropTypes from 'prop-types';
import { Link, useLocation } from 'react-router-dom';
import { usePlatformSettings } from '@/components/hooks/usePlatformSettings';
import { renderBrandLogo } from '@/components/common/BrandLogo';
import { renderHomeFooter } from '@/components/home/HomeSections';
import { Button } from '@/components/ui/button';
import { authUrl, pathOf } from '@/lib/safeNext';

/**
 * The page frame for visitors who are not signed in: a slim header with the
 * brand and Login / Register, then the forum, then the Home footer. Signed-in
 * members get the dashboard shell instead (see ForumApp).
 */
export default function PublicShell({ children }) {
  const location = useLocation();
  const { settings } = usePlatformSettings();
  const next = pathOf(location);
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground" data-testid="forum-public-shell">
      <a href="#forum-content" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">Skip to content</a>
      <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1400px] items-center justify-between gap-3 px-3 sm:px-5">
          <div className="flex items-center gap-4">
            <Link to="/home" className="flex items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Protocall home">
              {renderBrandLogo('h-8 w-8', '', 'dark')}
              <span className="font-display text-base font-extrabold tracking-tight">PROTOCALL</span>
            </Link>
            <Link to="/forum" className="hidden text-sm font-semibold text-primary sm:inline">Social Forum</Link>
          </div>
          <div className="flex items-center gap-2">
            <Button asChild variant="ghost" size="sm"><Link to={authUrl('/login', next)}>Login</Link></Button>
            <Button asChild size="sm"><Link to={authUrl('/register', next)}>Register</Link></Button>
          </div>
        </div>
      </header>
      <div className="flex-1">{children}</div>
      {renderHomeFooter(settings || {})}
    </div>
  );
}
PublicShell.propTypes = { children: PropTypes.node };
