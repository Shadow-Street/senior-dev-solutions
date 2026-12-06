import PropTypes from 'prop-types';
import { Flag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useAdminStats } from './forumAdminData';

/**
 * Reports, warnings, suspensions and blocks for forum content are decided in
 * Content Moderation (types "Forum post" and "Forum comment"); this panel only
 * points there so there is a single implementation.
 */
export default function ForumReports({ setActiveTab }) {
  const stats = useAdminStats('7d');
  const open = stats.data?.pending?.reports;
  return (
    <Card className="shadow-sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg"><Flag className="h-5 w-5 text-primary" aria-hidden="true" /> Reports, warnings and blocks</CardTitle>
        <CardDescription>
          Member reports about forum posts and comments are reviewed in Content Moderation, together with warnings, suspensions and blocks.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {typeof open === 'number' && (
          <p className="text-sm">
            <span className="font-semibold">{open}</span> open forum report{open === 1 ? '' : 's'} waiting for a decision.
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          In Content Moderation choose <span className="font-medium text-foreground">Forum post</span> or <span className="font-medium text-foreground">Forum comment</span> under
          &quot;Content type&quot; to see only forum reports.
        </p>
        <Button onClick={() => setActiveTab?.('content')} disabled={!setActiveTab}>Open Content Moderation</Button>
      </CardContent>
    </Card>
  );
}
ForumReports.propTypes = { setActiveTab: PropTypes.func };
