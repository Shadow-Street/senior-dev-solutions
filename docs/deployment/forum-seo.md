# Forum SEO: what the web server must route to Node

The React app is client-rendered, so crawlers and link previews (WhatsApp, X, LinkedIn)
see an empty page. The API process therefore answers a small set of public paths itself,
outside `/api`:

| Path | What Node returns |
|---|---|
| `/forum`, `/forum/trending`, `/forum/new`, `/forum/top`, `/forum/communities`, `/forum/community/:slug`, `/forum/post/:slug`, `/forum/u/:handle` | the built `dist/index.html` with `<title>`, description, canonical, Open Graph, Twitter card, `robots`, JSON-LD and a crawlable copy of the content inside `#root` (React replaces it on mount) |
| any other `/forum/...` path (`submit`, `saved`, `mine`, `search` ...) | the same shell with `noindex` and no content |
| `/sitemap.xml`, `/sitemaps/*.xml` | sitemap index and children (cached 10 minutes) |
| `/robots.txt` | allows `/forum`, blocks `/api/`, `/Dashboard`, `/SuperAdmin` and the member-only forum pages, lists the sitemap |

Posts that are not public (followers-only, draft, pending, removed, deleted, suspended
community, banned author) get HTTP 404 plus `noindex` and the bare shell, so members still
see them client-side after signing in and nothing private is ever in the HTML.

## Environment (backend `.env`)

- `PUBLIC_APP_URL` (**required in production: the API refuses to start without it**): the public site origin, e.g. `https://protocall.in`.
  Used for every absolute URL (canonical, `og:url`, sitemaps and the `Sitemap:` line of `robots.txt`). In
  development only, when it is unset, the server derives the origin from the request (one warning logged), and
  only for `localhost` / `127.0.0.1` or the host of `PUBLIC_API_BASE_URL`; any other host gets relative URLs and
  nothing derived from the request is cached.
- `SPA_INDEX_PATH` (optional): absolute path of the built `index.html`. Default:
  `<repo>/dist/index.html`. The file is cached and re-read when its modification time
  changes, so a new `npm run build` is picked up without restarting the API. If it does
  not exist the forum pages answer `503`.
- `PUBLIC_API_BASE_URL` (optional): used for the `og:image` of posts with an image.

The Node process must run on the same machine (or have the `dist/` folder mounted) because
it reads `index.html` from disk.

## Behind a proxy: TRUST_PROXY

**Default is OFF** (`TRUST_PROXY` unset = Node uses the direct peer address). Set `TRUST_PROXY=1` in the backend `.env` when nginx (one hop) is in front of Node, so `req.ip` and the per-IP
rate limits see the visitor and not nginx. Other values: `loopback`, a CIDR list, or `true` (trust every hop;
only if Node is unreachable except through your proxy). Leave it unset when Node is exposed directly, otherwise
anyone could spoof `X-Forwarded-For`.

## Content of banned or suspended accounts

Posts, comments, profiles, search hits, trending entries and sitemap URLs of accounts whose status is not
`active` are hidden everywhere except from admin / super_admin. The SEO pages answer 404 + `noindex`, and the
sitemaps drop the URLs within 10 minutes (the inactive-account list is cached for 30 seconds).

## nginx

Assuming nginx serves `dist/` for the SPA and proxies `/api` to Node on port 5000. Add the
`location` blocks below **before** the SPA fallback (`try_files ... /index.html`):

```nginx
# Public forum pages are rendered by Node (SEO), everything else stays static.
location ~ ^/forum(/|$) {
    proxy_pass         http://127.0.0.1:5000;
    proxy_set_header   Host              $host;
    proxy_set_header   X-Real-IP         $remote_addr;
    proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header   X-Forwarded-Proto $scheme;
}

location = /sitemap.xml        { proxy_pass http://127.0.0.1:5000; proxy_set_header Host $host; proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for; }
location ^~ /sitemaps/         { proxy_pass http://127.0.0.1:5000; proxy_set_header Host $host; proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for; }
location = /robots.txt         { proxy_pass http://127.0.0.1:5000; proxy_set_header Host $host; proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for; }
```

Static assets under `/assets/` (the hashed JS/CSS) must keep being served by nginx: the
Node pages only reference them. `public/og-forum.png` (default share image) is copied to
`dist/` by the build and served statically.

The per-IP limit on these routes (120 requests a minute) needs `TRUST_PROXY=1` (see above) to count visitors separately.

After editing: `sudo nginx -t && sudo systemctl reload nginx`.

## PM2 / Node-only setups

If there is no front proxy and Node serves everything, point a reverse proxy or CDN at Node
for the paths in the table above, or serve `dist/` with another static server on a different
port. The Express app deliberately does not serve the SPA bundle itself. Restart the API
after changing `.env` (`pm2 restart <name> --update-env`).

## Verify

```bash
# 1. Rendered, indexable post page (look for <title>, canonical, og:*, ld+json, #seo-content)
curl -s https://YOUR-DOMAIN/forum/post/<slug> | grep -E '<title>|rel="canonical"|og:title|application/ld\+json|seo-content|name="robots"'

# 2. Private / missing content: HTTP 404 and noindex, no content in the body
curl -s -o /dev/null -w '%{http_code}\n' https://YOUR-DOMAIN/forum/post/does-not-exist
curl -sI https://YOUR-DOMAIN/forum/post/does-not-exist | grep -i x-robots-tag

# 3. Crawler files
curl -s https://YOUR-DOMAIN/robots.txt
curl -s https://YOUR-DOMAIN/sitemap.xml
curl -s https://YOUR-DOMAIN/sitemaps/forum-posts-1.xml | head

# 4. Pretend to be a link-preview bot
curl -s -A 'facebookexternalhit/1.1' https://YOUR-DOMAIN/forum/post/<slug> | grep og:
```

A 503 from `/forum` means `index.html` was not found (check `SPA_INDEX_PATH` and that
`npm run build` was run on this machine); a sitemap page number past the last page is a 404; a 503 from `/sitemap.xml` means the forum tables
are not created yet (apply migration 026 or restart the API).

## Search Console

1. Add the property for the production domain (Domain or URL-prefix) and verify it.
2. Sitemaps > "Add a new sitemap" > enter `sitemap.xml` > Submit. Google then follows the
   child sitemaps (`static`, `forum-communities`, `forum-users`, `forum-posts-N`).
3. Use URL Inspection on one post URL and on `/forum` to check "Page is indexable" and the
   rendered HTML; then "Request indexing".
4. Rich results: paste a post URL into the Rich Results Test to confirm the
   `DiscussionForumPosting` structured data.
