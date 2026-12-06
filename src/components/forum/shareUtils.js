import { toast } from 'sonner';

export const absoluteUrl = (path) => `${window.location.origin}${path}`;

export async function copyLink(path) {
  try {
    await navigator.clipboard.writeText(absoluteUrl(path));
    toast.success('Link copied');
  } catch {
    toast.error('Could not copy the link');
  }
}

export async function sharePath(path, title) {
  const url = absoluteUrl(path);
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, url });
      return;
    } catch (e) {
      if (e?.name === 'AbortError') return;
    }
  }
  await copyLink(path);
}

export const postPath = (post) => post.url || `/forum/post/${post.slug}`;
