# ExtraReach redesign (local)

Local redesign + first weekly journal post for **ExtraReach** (Hector Jones / Carlos, chief designer). Offline-friendly static HTML/CSS—no build step, no trackers.

## Preview locally

From this folder:

```bash
cd /workspace/extrareach-redesign
python3 -m http.server 8080
```

Then open `http://localhost:8080/`. Other pages can also be opened directly via `file://`, but search needs the local server to load its JSON index.

## Images (Carlos)

Drop generated PNGs into `images/` using these exact names:

| File | Used on |
|------|---------|
| `images/extrareach-hero-passive-house.png` | Homepage hero |
| `images/extrareach-envelope-diagram.png` | Featured post card + post hero |
| `images/extrareach-interior-daylight.png` | Mid-article image in the weekly post |

Until the PNGs land, pages show a soft fallback placeholder (via `onerror`).

## Pages

- `index.html` — redesigned homepage
- `post-phius-2024-what-changed.html` — first weekly post (Sep 2026)
- `basics.html` / `journal.html` / `resources.html` — stubs with shared chrome
- `styles.css` — design system

## What changed vs live extrareach.com

| Live site | This redesign |
|-----------|----------------|
| Dark navy, sparse, text-only | Same navy editorial base, richer cards/hero/trust |
| System fonts, minimal hierarchy | Clear hierarchy, bordered cards, hover affordances |
| Nav links were `#` placeholders | Real local links across all pages |
| No images | Hero + envelope + interior image slots |
| Two January 2026 posts only | Those titles kept as older cards + new Sep 2026 weekly post |
| About/topics sidebar only | Trust card (Hector / planning-stage) + sidebar + CTAs |
| No mobile nav pattern | Compact header + hamburger menu under 640px |
| No weekly standards/incentives deep dive | Full first post with cited Phius / IRS / WA sources |

Still lean: one CSS file, tiny inline JS for mobile nav only, no third-party scripts or fonts.

## Keyword search

`search.html` searches a committed `search-index.json` entirely in the browser.
It uses vanilla JavaScript and needs no paid service, external search library, or build server.

After adding, editing, renaming, or deleting a post or page, run this from the repository root:

```bash
python3 scripts/build-search-index.py
```

Commit `search-index.json` along with the page changes. The script uses only the Python 3
standard library, reads every root-level ExtraReach HTML page with a main element,
and adds the header search link if a page is missing it.

For weekly sweeps, copy an existing post or the tour template and publish as usual. The only
additional step is to run the command above before opening or updating the publishing PR.
Continue updating the journal, homepage, and sitemap as before.
When adding a completely new standalone page, include the usual ExtraReach header, canonical
tag, Cloudflare beacon, and sitemap entry.

An optional check makes no changes:

```bash
python3 scripts/build-search-index.py --check
```

The index excludes the search page itself, the tour template, Google's verification file, and
the separate Afro-A-Pie app pages. To exclude another page, add `data-search-exclude` to its
`<main>` element. New root-level pages are otherwise included automatically.

Search is case-insensitive and matches titles, descriptions, headings, and body text. All
keywords must appear somewhere on the page; pages with more matching title keywords rank first.

Put double quotes around words to search for an exact phrase, for example
"air source heat pump". Straight and curly double quotes both work, and phrases ignore
differences in capitalization, hyphens, and whitespace. Put a minus directly before a word
or quoted phrase to exclude it, for example solar -battery or solar -"net metering".
A hyphen within a word, as in heat-pump, does not exclude anything.
