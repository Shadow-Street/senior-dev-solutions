import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Bold, Italic, Link2, List, Loader2, Paperclip, Quote, Save, Send, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import StockSearch from '@/components/stocks/StockSearch';
import { QueryError } from '@/components/forum/ForumBits';
import Markdown from '@/components/forum/Markdown';
import { buildPostPayload, buildPostSchema, normaliseExchange, normaliseTag, validLink } from '@/components/forum/composerSchema';
import { uploadForumFile, validateForumFile } from '@/components/forum/forumUploads';
import { useCommunities, useCommunity, useForumOptions, usePost } from '@/components/forum/useForumData';
import { DEFAULT_LIMITS, EXCHANGES, POST_TYPES, forumApi, forumErrorMessage } from '@/lib/forumApi';
import { useDocumentMeta } from '@/lib/useDocumentMeta';

const SELECT = 'mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const ERR = 'mt-1 text-xs text-sell-muted-foreground';
const TOOL = 'inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** /forum/submit (new) and /forum/submit?edit=<slug> (edit). Members only. */
export default function SubmitPage() {
  const [params] = useSearchParams();
  const editSlug = params.get('edit') || '';
  const communitySlug = params.get('community') || '';
  const navigate = useNavigate();
  const qc = useQueryClient();
  const options = useForumOptions().data;
  const limits = { ...DEFAULT_LIMITS, ...(options?.limits || {}) };
  const existing = usePost(editSlug);
  const communities = useCommunities({ sort: 'popular' });
  const preset = useCommunity(communitySlug);
  const intent = useRef('publish');
  const bodyRef = useRef(null);
  const [preview, setPreview] = useState(false);
  const [stock, setStock] = useState(null);
  const [tags, setTags] = useState([]);
  const [tagText, setTagText] = useState('');
  const [links, setLinks] = useState([]);
  const [linkText, setLinkText] = useState('');
  const [linkError, setLinkError] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(null);

  const { register, handleSubmit, reset, setValue, getValues, watch, formState: { errors } } = useForm({
    resolver: (values, ctx, opts) => zodResolver(buildPostSchema(limits, intent.current === 'publish'))(values, ctx, opts),
    defaultValues: { title: '', community_id: '', post_type: 'general_opinion', exchange: '', body: '', visibility: 'everyone' },
  });
  useDocumentMeta({ title: `${editSlug ? 'Edit post' : 'Create post'} | Protocall Social Forum` });

  // Pre-select a community from ?community=
  useEffect(() => {
    if (editSlug || !preset.data?.id) return;
    if (!getValues('community_id')) setValue('community_id', preset.data.id);
  }, [editSlug, preset.data, getValues, setValue]);

  // Prefill when editing
  const loaded = existing.data;
  useEffect(() => {
    if (!editSlug || !loaded) return;
    reset({
      title: loaded.title, community_id: loaded.community?.id || '', post_type: loaded.post_type || 'general_opinion',
      exchange: loaded.stock?.exchange ? normaliseExchange(loaded.stock.exchange) : '', body: loaded.body || '', visibility: loaded.visibility || 'everyone',
    });
    setStock(loaded.stock || null);
    setTags(loaded.tags || []);
    setLinks(loaded.links || []);
    setAttachments((loaded.attachments || []).map((a) => ({ key: a.key, url: a.url, name: a.name, kind: a.kind })));
  }, [editSlug, loaded, reset]);

  const communityOptions = [...(communities.items || [])];
  if (preset.data && !communityOptions.some((c) => c.id === preset.data.id)) communityOptions.unshift(preset.data);
  if (loaded?.community && !communityOptions.some((c) => c.id === loaded.community.id)) communityOptions.unshift(loaded.community);

  // ---- markdown toolbar
  const { ref: formRef, ...bodyField } = register('body');
  const apply = (before, after, placeholder) => {
    const el = bodyRef.current;
    if (!el) return;
    const value = getValues('body') || '';
    const { selectionStart: s, selectionEnd: e } = el;
    const selected = value.slice(s, e) || placeholder;
    const next = `${value.slice(0, s)}${before}${selected}${after}${value.slice(e)}`;
    setValue('body', next, { shouldDirty: true });
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(s + before.length, s + before.length + selected.length); });
  };
  const linePrefix = (prefix) => {
    const el = bodyRef.current;
    if (!el) return;
    const value = getValues('body') || '';
    const s = value.lastIndexOf('\n', el.selectionStart - 1) + 1;
    const block = value.slice(s, el.selectionEnd || s) || 'item';
    const next = `${value.slice(0, s)}${block.split('\n').map((l) => `${prefix}${l}`).join('\n')}${value.slice(el.selectionEnd || s)}`;
    setValue('body', next, { shouldDirty: true });
    requestAnimationFrame(() => el.focus());
  };

  // ---- tags, links, attachments
  const addTag = () => {
    const parts = tagText.split(/[,\s]+/).map(normaliseTag).filter(Boolean);
    if (!parts.length) { setTagText(''); return; }
    const merged = [...new Set([...tags, ...parts])];
    if (merged.length > limits.tags_max) toast.error(`You can add up to ${limits.tags_max} tags.`);
    setTags(merged.slice(0, limits.tags_max));
    setTagText('');
  };
  const addLink = () => {
    const raw = linkText.trim();
    if (!raw) return;
    const href = validLink(raw);
    if (!href) { setLinkError('Enter a full link starting with http:// or https://'); return; }
    if (links.length >= limits.links_max) { setLinkError(`You can add up to ${limits.links_max} links.`); return; }
    setLinks([...new Set([...links, href])]);
    setLinkText('');
    setLinkError('');
  };
  const pickFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    if (attachments.length + files.length > limits.attachments_max) { toast.error(`You can attach up to ${limits.attachments_max} files.`); return; }
    for (const f of files) {
      const problem = validateForumFile(f, { maxBytes: limits.attachment_bytes, allowPdf: true });
      if (problem) { toast.error(problem); return; }
    }
    setUploading(true);
    try {
      const done = [];
      for (const f of files) done.push(await uploadForumFile(f));
      setAttachments((prev) => [...prev, ...done]);
    } catch (err) {
      toast.error(forumErrorMessage(err, 'Upload failed. Please try again.'));
    } finally {
      setUploading(false);
    }
  };

  // ---- submit
  const submit = (status) => {
    intent.current = status === 'draft' ? 'draft' : 'publish';
    return handleSubmit(async (values) => {
      setSubmitting(status);
      try {
        const payload = buildPostPayload({ values, stock, tags, links, attachments, status, editing: Boolean(editSlug && loaded), hadStock: Boolean(loaded?.stock) });
        const saved = editSlug && loaded ? await forumApi.updatePost(loaded.id, payload) : await forumApi.createPost(payload);
        qc.invalidateQueries({ queryKey: ['forum', 'feed'] });
        qc.invalidateQueries({ queryKey: ['forum', 'post'] });
        if (status === 'draft') {
          toast.success('Draft saved');
          navigate('/forum/mine?status=draft');
        } else if (saved?.status === 'pending') {
          toast.success(saved.notice || 'Your post is awaiting review');
          navigate(saved?.slug ? `/forum/post/${saved.slug}` : '/forum/mine?status=pending');
        } else {
          toast.success(editSlug ? 'Post updated' : 'Post published');
          navigate(saved?.url || `/forum/post/${saved?.slug}`);
        }
      } catch (e) {
        toast.error(forumErrorMessage(e, 'Could not save your post.'));
      } finally {
        setSubmitting(null);
      }
    })();
  };

  if (editSlug && existing.isPending) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin" role="status" aria-label="Loading post" /></div>;
  if (editSlug && existing.isError) return <QueryError error={existing.error} onRetry={existing.refetch} />;
  if (editSlug && loaded && !loaded.viewer?.is_author) return <QueryError error={{ response: { status: 403, data: { error: 'You can only edit your own posts.' } } }} />;

  const body = watch('body') || '';
  const busy = Boolean(submitting) || uploading;

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{editSlug ? 'Edit post' : 'Create post'}</h1>
        <p className="mt-1 text-sm text-muted-foreground">Share a view with the community. No tips, no pump-and-dump calls.</p>
      </div>
      <form onSubmit={(e) => e.preventDefault()} className="space-y-4 rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5" aria-label="Post editor" noValidate>
        <div>
          <Label htmlFor="post-title">Title</Label>
          <Input id="post-title" className="mt-1" maxLength={limits.title_max} aria-invalid={Boolean(errors.title)} {...register('title')} />
          {errors.title && <p className={ERR} role="alert">{errors.title.message}</p>}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="post-community">Community</Label>
            {editSlug ? (
              <p id="post-community" className="mt-1 flex h-10 items-center rounded-md border border-input bg-surface-2 px-3 text-sm text-muted-foreground">
                {loaded?.community?.name || 'Community'} <span className="ml-2 text-xs">(cannot be changed)</span>
              </p>
            ) : (
              <select id="post-community" className={SELECT} aria-invalid={Boolean(errors.community_id)} {...register('community_id')}>
                <option value="">Choose a community</option>
                {communityOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )}
            {errors.community_id && <p className={ERR} role="alert">{errors.community_id.message}</p>}
          </div>
          <div>
            <Label htmlFor="post-type">Post type</Label>
            <select id="post-type" className={SELECT} {...register('post_type')}>
              {POST_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-[1fr_160px]">
          <div>
            <Label>Stock (optional)</Label>
            <div className="mt-1">
              {stock ? (
                <div className="flex items-center justify-between rounded-md border border-input px-3 py-2 text-sm">
                  <span>{stock.name} · {stock.symbol}</span>
                  <button type="button" aria-label="Remove stock" className={TOOL} onClick={() => { setStock(null); setValue('exchange', ''); }}><X className="h-4 w-4" /></button>
                </div>
              ) : (
                <StockSearch placeholder="Search a company or ticker" onStockSelect={(s) => {
                  setStock({ symbol: s.symbol, name: s.company_name || s.name || s.symbol, exchange: normaliseExchange(s.exchange) });
                  if (s.exchange) setValue('exchange', normaliseExchange(s.exchange));
                }} />
              )}
            </div>
          </div>
          <div>
            <Label htmlFor="post-exchange">Exchange</Label>
            <select id="post-exchange" className={SELECT} {...register('exchange')}>
              <option value="">Not specified</option>
              {EXCHANGES.map((x) => <option key={x} value={x}>{x === 'OTHER' ? 'Other' : x}</option>)}
            </select>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <Label htmlFor="post-body">Your post</Label>
            <div className="flex items-center gap-0.5" role="toolbar" aria-label="Formatting">
              <button type="button" className={TOOL} aria-label="Bold" onClick={() => apply('**', '**', 'bold text')}><Bold className="h-4 w-4" /></button>
              <button type="button" className={TOOL} aria-label="Italic" onClick={() => apply('*', '*', 'italic text')}><Italic className="h-4 w-4" /></button>
              <button type="button" className={TOOL} aria-label="Bulleted list" onClick={() => linePrefix('- ')}><List className="h-4 w-4" /></button>
              <button type="button" className={TOOL} aria-label="Link" onClick={() => apply('[', '](https://)', 'link text')}><Link2 className="h-4 w-4" /></button>
              <button type="button" className={TOOL} aria-label="Quote" onClick={() => linePrefix('> ')}><Quote className="h-4 w-4" /></button>
              <Button type="button" variant="ghost" size="sm" aria-pressed={preview} onClick={() => setPreview((p) => !p)}>{preview ? 'Edit' : 'Preview'}</Button>
            </div>
          </div>
          {preview ? (
            <div className="mt-1 min-h-[12rem] rounded-md border border-input bg-background p-3" aria-live="polite">
              {body.trim() ? <Markdown text={body} /> : <p className="text-sm text-muted-foreground">Nothing to preview yet.</p>}
            </div>
          ) : (
            <Textarea id="post-body" rows={10} className="mt-1" maxLength={limits.body_max} aria-invalid={Boolean(errors.body)}
              ref={(el) => { formRef(el); bodyRef.current = el; }} {...bodyField} />
          )}
          <p className="mt-1 text-xs text-muted-foreground">{body.length.toLocaleString('en-IN')} / {limits.body_max.toLocaleString('en-IN')}. Supports bold, italic, lists, quotes and links. HTML is not rendered.</p>
          {errors.body && <p className={ERR} role="alert">{errors.body.message}</p>}
        </div>

        <div>
          <Label htmlFor="post-tags">Tags (up to {limits.tags_max})</Label>
          <div className="mt-1 flex gap-2">
            <Input id="post-tags" value={tagText} placeholder="nifty, ipo" onChange={(e) => setTagText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(); } }} />
            <Button type="button" variant="outline" onClick={addTag} disabled={tags.length >= limits.tags_max}>Add</Button>
          </div>
          {tags.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Tags">
              {tags.map((t) => (
                <li key={t} className="inline-flex items-center gap-1 rounded-full bg-premium-muted px-2.5 py-0.5 text-xs text-primary">
                  #{t}<button type="button" aria-label={`Remove tag ${t}`} onClick={() => setTags(tags.filter((x) => x !== t))}><X className="h-3 w-3" /></button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <Label htmlFor="post-attachments">Attachments</Label>
          <div className="mt-1 flex items-center gap-2">
            <Input id="post-attachments" type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif,application/pdf" onChange={pickFiles} disabled={uploading || attachments.length >= limits.attachments_max} className="cursor-pointer" />
            {uploading && <Loader2 className="h-4 w-4 animate-spin" aria-label="Uploading" />}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Images are public; PDFs are private to signed-in readers. Up to {limits.attachments_max} files, {Math.round(limits.attachment_bytes / 1048576)} MB each.</p>
          {attachments.length > 0 && (
            <ul className="mt-2 space-y-1" aria-label="Attached files">
              {attachments.map((a) => (
                <li key={a.key} className="flex items-center gap-2 rounded-md bg-surface-2 px-2 py-1 text-sm">
                  <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{a.name || a.key}</span>
                  <button type="button" aria-label={`Remove ${a.name || 'attachment'}`} className={TOOL} onClick={() => setAttachments(attachments.filter((x) => x.key !== a.key))}><X className="h-4 w-4" /></button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <Label htmlFor="post-link">Reference links (up to {limits.links_max})</Label>
          <div className="mt-1 flex gap-2">
            <Input id="post-link" inputMode="url" value={linkText} placeholder="https://…" aria-invalid={Boolean(linkError)}
              onChange={(e) => { setLinkText(e.target.value); setLinkError(''); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLink(); } }} />
            <Button type="button" variant="outline" onClick={addLink}>Add</Button>
          </div>
          {linkError && <p className={ERR} role="alert">{linkError}</p>}
          {links.length > 0 && (
            <ul className="mt-2 space-y-1" aria-label="Reference links">
              {links.map((l) => (
                <li key={l} className="flex items-center gap-2 rounded-md bg-surface-2 px-2 py-1 text-sm">
                  <span className="min-w-0 flex-1 truncate">{l}</span>
                  <button type="button" aria-label={`Remove link ${l}`} className={TOOL} onClick={() => setLinks(links.filter((x) => x !== l))}><X className="h-4 w-4" /></button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <fieldset>
          <legend className="text-sm font-medium">Visibility</legend>
          <div className="mt-1 flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-sm"><input type="radio" value="everyone" className="h-4 w-4 accent-primary" {...register('visibility')} />Everyone</label>
            <label className="flex items-center gap-2 text-sm"><input type="radio" value="followers" className="h-4 w-4 accent-primary" {...register('visibility')} />My followers only</label>
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="ghost" asChild><Link to="/forum">Cancel</Link></Button>
          {(!editSlug || loaded?.status === 'draft') && (
            <Button type="button" variant="outline" disabled={busy} onClick={() => submit('draft')}>
              {submitting === 'draft' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="mr-2 h-4 w-4" aria-hidden="true" />}Save draft
            </Button>
          )}
          <Button type="button" disabled={busy} onClick={() => submit('published')}>
            {submitting === 'published' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="mr-2 h-4 w-4" aria-hidden="true" />}Publish
          </Button>
        </div>
      </form>
    </>
  );
}
