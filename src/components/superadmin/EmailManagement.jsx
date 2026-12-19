import { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Mail, Send, CheckCircle2, AlertCircle, RefreshCw, Save, FileText, History } from 'lucide-react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';

export default function EmailManagement() {
  const [config, setConfig] = useState({
    host: 'smtp.gmail.com',
    port: 587,
    user: '',
    pass: '',
    fromName: 'Protocall',
    fromEmail: '',
    configured: false,
  });
  const [testEmail, setTestEmail] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);
  const [testing, setTesting] = useState(false);

  const [templates, setTemplates] = useState([]);
  const [selectedTpl, setSelectedTpl] = useState(null);
  const [savingTpl, setSavingTpl] = useState(false);

  const [logs, setLogs] = useState({ items: [], summary: { sent: 0, failed: 0, skipped: 0 } });
  const [loadingLogs, setLoadingLogs] = useState(false);

  const loadAll = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const [cfgRes, tplRes, logsRes] = await Promise.all([
        apiClient.get('/emails/config').catch(() => ({ data: null })),
        apiClient.get('/emails/templates').catch(() => ({ data: [] })),
        apiClient.get('/emails/logs', { params: { limit: 50 } }).catch(() => ({ data: { items: [], summary: {} } })),
      ]);
      if (cfgRes.data) {
        setConfig((prev) => ({ ...prev, ...cfgRes.data, pass: '' }));
      }
      const tplList = Array.isArray(tplRes.data) ? tplRes.data : [];
      setTemplates(tplList);
      if (tplList.length > 0 && !selectedTpl) {
        setSelectedTpl(tplList[0]);
      }
      if (logsRes.data) {
        setLogs({
          items: Array.isArray(logsRes.data.items) ? logsRes.data.items : [],
          summary: logsRes.data.summary || { sent: 0, failed: 0, skipped: 0 },
        });
      }
    } finally {
      setLoadingLogs(false);
    }
  }, [selectedTpl]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSaveConfig = async (e) => {
    e.preventDefault();
    setSavingConfig(true);
    try {
      const { data } = await apiClient.put('/emails/config', {
        host: config.host,
        port: Number(config.port),
        user: config.user,
        pass: config.pass || undefined,
        fromName: config.fromName,
        fromEmail: config.fromEmail,
      });
      setConfig((prev) => ({ ...prev, ...data, pass: '' }));
      toast.success('SMTP configuration updated.');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not update SMTP configuration.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSendTest = async () => {
    if (!testEmail.trim()) {
      toast.error('Enter a recipient email address for the test.');
      return;
    }
    setTesting(true);
    try {
      const { data } = await apiClient.post('/emails/test', { to: testEmail.trim() });
      toast.success(`Test email sent! (${data.messageId || 'OK'})`);
      loadAll();
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Test email failed.');
      loadAll();
    } finally {
      setTesting(false);
    }
  };

  const handleSaveTemplate = async () => {
    if (!selectedTpl) return;
    setSavingTpl(true);
    try {
      const { data } = await apiClient.put(`/emails/templates/${encodeURIComponent(selectedTpl.name)}`, {
        subject: selectedTpl.subject,
        body: selectedTpl.body,
        is_active: selectedTpl.is_active !== false,
      });
      setTemplates((prev) => prev.map((t) => (t.name === data.name ? data : t)));
      setSelectedTpl(data);
      toast.success(`Template "${data.name}" saved.`);
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not save template.');
    } finally {
      setSavingTpl(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-ink flex items-center gap-2">
            <Mail className="w-5 h-5 text-[#6D28D9]" />
            Email Notifications & SMTP
          </h2>
          <p className="text-xs text-subtle">
            Configure SMTP delivery, test email connectivity, customize templates, and audit delivery logs.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge className={config.configured ? 'bg-emerald-500/15 text-emerald-600' : 'bg-amber-500/15 text-amber-600'}>
            {config.configured ? 'SMTP Configured' : 'SMTP Not Configured'}
          </Badge>
          <Button type="button" variant="outline" size="sm" onClick={loadAll}>
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loadingLogs ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      <Tabs defaultValue="smtp" className="space-y-4">
        <TabsList>
          <TabsTrigger value="smtp">SMTP & Test</TabsTrigger>
          <TabsTrigger value="templates">Email Templates ({templates.length})</TabsTrigger>
          <TabsTrigger value="logs">
            Delivery Logs ({logs.summary.sent || 0} sent / {logs.summary.failed || 0} failed)
          </TabsTrigger>
        </TabsList>

        <TabsContent value="smtp" className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">SMTP Provider Configuration</CardTitle>
                <CardDescription>
                  Runtime override (or set <code>SMTP_HOST</code>, <code>SMTP_PORT</code>, <code>SMTP_USER</code>, <code>SMTP_PASS</code> in backend <code>.env</code>).
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleSaveConfig} className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>SMTP Host</Label>
                      <Input value={config.host || ''} onChange={(e) => setConfig((p) => ({ ...p, host: e.target.value }))} />
                    </div>
                    <div className="space-y-1">
                      <Label>SMTP Port</Label>
                      <Input type="number" value={config.port || 587} onChange={(e) => setConfig((p) => ({ ...p, port: e.target.value }))} />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>SMTP Username</Label>
                      <Input value={config.user || ''} onChange={(e) => setConfig((p) => ({ ...p, user: e.target.value }))} />
                    </div>
                    <div className="space-y-1">
                      <Label>SMTP Password</Label>
                      <Input type="password" placeholder="Leave blank to keep current" value={config.pass || ''} onChange={(e) => setConfig((p) => ({ ...p, pass: e.target.value }))} />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>From Name</Label>
                      <Input value={config.fromName || 'Protocall'} onChange={(e) => setConfig((p) => ({ ...p, fromName: e.target.value }))} />
                    </div>
                    <div className="space-y-1">
                      <Label>From Email</Label>
                      <Input type="email" value={config.fromEmail || ''} onChange={(e) => setConfig((p) => ({ ...p, fromEmail: e.target.value }))} />
                    </div>
                  </div>
                  <Button type="submit" disabled={savingConfig} className="bg-[#6D28D9] hover:bg-[#5B21B6] text-white">
                    <Save className="w-4 h-4 mr-1.5" />
                    {savingConfig ? 'Saving...' : 'Save SMTP Settings'}
                  </Button>
                </form>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Test Email Configuration</CardTitle>
                <CardDescription>Send a test message to verify SMTP connectivity and sender headers.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-1.5">
                  <Label>Recipient Email</Label>
                  <Input
                    type="email"
                    placeholder="admin@protocall.in"
                    value={testEmail}
                    onChange={(e) => setTestEmail(e.target.value)}
                  />
                </div>
                <Button
                  type="button"
                  disabled={testing}
                  className="bg-[#6D28D9] hover:bg-[#5B21B6] text-white"
                  onClick={handleSendTest}
                >
                  <Send className="w-4 h-4 mr-1.5" />
                  {testing ? 'Sending Test...' : 'Send Test Email'}
                </Button>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="templates">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="lg:col-span-1">
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#6D28D9]" />
                  Templates
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-1.5">
                {templates.map((tpl) => (
                  <button
                    key={tpl.name}
                    type="button"
                    onClick={() => setSelectedTpl(tpl)}
                    className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors ${
                      selectedTpl?.name === tpl.name
                        ? 'bg-[#6D28D9]/15 text-[#6D28D9] font-semibold'
                        : 'hover:bg-surface-2 text-ink'
                    }`}
                  >
                    <div className="truncate">{tpl.name}</div>
                    <div className="text-[11px] text-subtle truncate">{tpl.subject}</div>
                  </button>
                ))}
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-base">
                  {selectedTpl ? `Edit Template: ${selectedTpl.name}` : 'Select a template'}
                </CardTitle>
              </CardHeader>
              {selectedTpl && (
                <CardContent className="space-y-3">
                  <div className="space-y-1">
                    <Label>Subject</Label>
                    <Input
                      value={selectedTpl.subject || ''}
                      onChange={(e) => setSelectedTpl((p) => ({ ...p, subject: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Body</Label>
                    <Textarea
                      rows={6}
                      value={selectedTpl.body || ''}
                      onChange={(e) => setSelectedTpl((p) => ({ ...p, body: e.target.value }))}
                    />
                  </div>
                  <Button
                    type="button"
                    disabled={savingTpl}
                    className="bg-[#6D28D9] hover:bg-[#5B21B6] text-white"
                    onClick={handleSaveTemplate}
                  >
                    <Save className="w-4 h-4 mr-1.5" />
                    {savingTpl ? 'Saving...' : 'Save Template'}
                  </Button>
                </CardContent>
              )}
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="logs">
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <History className="w-4 h-4 text-[#6D28D9]" />
                Recent Email Delivery Logs
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Recipient</TableHead>
                    <TableHead>Subject</TableHead>
                    <TableHead>Template</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Error / Info</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {logs.items.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-sm text-subtle py-6">
                        No email delivery logs recorded yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    logs.items.map((log) => (
                      <TableRow key={log.id}>
                        <TableCell className="text-xs font-medium">{log.to_email}</TableCell>
                        <TableCell className="text-xs">{log.subject}</TableCell>
                        <TableCell className="text-xs text-subtle">{log.template_key || '—'}</TableCell>
                        <TableCell>
                          {log.status === 'sent' ? (
                            <Badge className="bg-emerald-500/15 text-emerald-600 text-[10px]">
                              <CheckCircle2 className="w-3 h-3 mr-1" />
                              sent
                            </Badge>
                          ) : (
                            <Badge className="bg-amber-500/15 text-amber-600 text-[10px]">
                              <AlertCircle className="w-3 h-3 mr-1" />
                              {log.status}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-subtle max-w-xs truncate">
                          {log.error_message || '—'}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
