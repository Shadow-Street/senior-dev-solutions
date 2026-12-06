import { useEffect } from 'react';

function setHeadTag(selector, create, apply) {
  let el = document.head.querySelector(selector);
  const created = !el;
  if (!el) {
    el = create();
    document.head.appendChild(el);
  }
  const previous = apply(el);
  return () => {
    if (created) el.remove();
    else previous();
  };
}

/**
 * Client-side title, description and canonical for a page. The server-side
 * SEO layer is separate; this keeps the tab title and in-app navigation right.
 */
export function useDocumentMeta({ title, description, canonical } = {}) {
  useEffect(() => {
    const cleanups = [];
    const oldTitle = document.title;
    if (title) document.title = title;
    if (description) {
      cleanups.push(setHeadTag('meta[name="description"]', () => {
        const m = document.createElement('meta');
        m.setAttribute('name', 'description');
        return m;
      }, (el) => {
        const prev = el.getAttribute('content');
        el.setAttribute('content', description);
        return () => el.setAttribute('content', prev ?? '');
      }));
    }
    if (canonical) {
      cleanups.push(setHeadTag('link[rel="canonical"]', () => {
        const l = document.createElement('link');
        l.setAttribute('rel', 'canonical');
        return l;
      }, (el) => {
        const prev = el.getAttribute('href');
        el.setAttribute('href', canonical);
        return () => el.setAttribute('href', prev ?? '');
      }));
    }
    return () => {
      if (title) document.title = oldTitle;
      cleanups.forEach((fn) => fn());
    };
  }, [title, description, canonical]);
}

export const canonicalFor = (path) => `${window.location.origin}${path}`;
