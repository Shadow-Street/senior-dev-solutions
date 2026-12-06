import { useState } from 'react';
import PropTypes from 'prop-types';
import { Menu } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import ForumNav from './ForumNav';
import ForumRail from './ForumRail';

/**
 * Three columns on desktop (feeds + communities | content | highlights),
 * two on tablet, one on mobile where the communities open in a sheet.
 * Never sets its own viewport height: the dashboard's <main> is the scroller.
 */
export default function ForumLayout({ children, rail = true }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mx-auto w-full max-w-[1400px] px-3 py-4 sm:px-5">
      <div className="mb-3 lg:hidden">
        <Button variant="outline" size="sm" onClick={() => setOpen(true)} aria-haspopup="dialog">
          <Menu className="mr-2 h-4 w-4" aria-hidden="true" />Feeds &amp; communities
        </Button>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent side="left" className="w-[85vw] max-w-xs overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Social Forum</SheetTitle>
              <SheetDescription className="sr-only">Browse feeds and communities</SheetDescription>
            </SheetHeader>
            <div className="mt-4"><ForumNav onNavigate={() => setOpen(false)} /></div>
          </SheetContent>
        </Sheet>
      </div>
      <div className={rail ? 'grid gap-5 lg:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,1fr)_300px]' : 'grid gap-5 lg:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,1fr)]'}>
        <div className="hidden lg:block">
          <div className="sticky top-4 max-h-[calc(100dvh-7rem)] overflow-y-auto pr-1"><ForumNav /></div>
        </div>
        <section id="forum-content" className="min-w-0 space-y-4" aria-label="Forum content">{children}</section>
        {rail && <div className="hidden xl:block"><div className="sticky top-4 max-h-[calc(100dvh-7rem)] overflow-y-auto pr-1"><ForumRail /></div></div>}
      </div>
    </div>
  );
}
ForumLayout.propTypes = { children: PropTypes.node, rail: PropTypes.bool };
