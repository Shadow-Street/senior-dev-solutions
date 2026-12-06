import { useState } from 'react';
import PropTypes from 'prop-types';
import { QueryClientProvider } from '@tanstack/react-query';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { createAdminQueryClient } from './forumAdminData';
import ForumOverview from './ForumOverview';
import ApprovalQueue from './ApprovalQueue';
import ForumPosts from './ForumPosts';
import ForumComments from './ForumComments';
import ForumCommunities from './ForumCommunities';
import ForumSettings from './ForumSettings';
import ForumReports from './ForumReports';

const SECTIONS = [
  { value: 'overview', label: 'Overview' },
  { value: 'approvals', label: 'Approval queue' },
  { value: 'posts', label: 'Posts' },
  { value: 'comments', label: 'Comments' },
  { value: 'communities', label: 'Communities' },
  { value: 'reports', label: 'Reports and bans' },
  { value: 'settings', label: 'Settings' },
];

/**
 * Super Admin > Social Forum. Admin-only on the server (/api/forum/admin);
 * this component hides nothing for security, the API refuses non-admins (403).
 */
export default function ForumManagement({ setActiveTab }) {
  const [client] = useState(createAdminQueryClient);
  const [tab, setTab] = useState('overview');
  return (
    <QueryClientProvider client={client}>
      <Tabs value={tab} onValueChange={setTab} className="space-y-6">
        <TabsList className="h-auto flex-wrap justify-start gap-1" aria-label="Social Forum sections">
          {SECTIONS.map((s) => <TabsTrigger key={s.value} value={s.value}>{s.label}</TabsTrigger>)}
        </TabsList>
        <TabsContent value="overview"><ForumOverview onNavigate={setTab} /></TabsContent>
        <TabsContent value="approvals"><ApprovalQueue /></TabsContent>
        <TabsContent value="posts"><ForumPosts /></TabsContent>
        <TabsContent value="comments"><ForumComments /></TabsContent>
        <TabsContent value="communities"><ForumCommunities /></TabsContent>
        <TabsContent value="reports"><ForumReports setActiveTab={setActiveTab} /></TabsContent>
        <TabsContent value="settings"><ForumSettings /></TabsContent>
      </Tabs>
    </QueryClientProvider>
  );
}
ForumManagement.propTypes = { setActiveTab: PropTypes.func };
