#!/usr/bin/env python3
"""Build the committed ExtraReach search index. Uses only Python's standard library.

Usage: python3 scripts/build-search-index.py
       python3 scripts/build-search-index.py --check
"""
import argparse
import json
import re
import sys
from datetime import date
from pathlib import Path
from html.parser import HTMLParser
from urllib.parse import quote
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "search-index.json"
EXCLUDED = {"search.html", "post-tour-interview-template.html"}
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link",
        "meta", "param", "source", "track", "wbr"}
BLOCK = {"address", "article", "aside", "blockquote", "br", "dd", "div", "dl",
         "dt", "figcaption", "figure", "footer", "h1", "h2", "h3", "h4", "h5",
         "h6", "header", "hr", "li", "main", "ol", "p", "pre", "section",
         "table", "td", "th", "tr", "ul"}
SEARCH_LINK = (
    '<a class="search-header-link" href="search.html" aria-label="Search ExtraReach" '
    'title="Search ExtraReach"><svg viewBox="0 0 24 24" width="20" height="20" '
    'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" '
    'aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"/>'
    '<path d="m20 20-4-4"/></svg><span>Search</span></a>'
)


class Node:
    def __init__(self, tag="", attrs=None):
        self.tag = tag
        self.attrs = dict(attrs or [])
        self.children = []

    def classes(self):
        return (self.attrs.get("class") or "").split()

    def find_all(self, predicate):
        result = []
        for child in self.children:
            if isinstance(child, Node):
                if predicate(child):
                    result.append(child)
                result.extend(child.find_all(predicate))
        return result

    def find(self, predicate):
        for child in self.children:
            if isinstance(child, Node):
                if predicate(child):
                    return child
                found = child.find(predicate)
                if found is not None:
                    return found
        return None


class Parser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("root")
        self.stack = [self.root]

    def handle_starttag(self, tag, attrs):
        # Handle common omitted closing tags.
        if tag in {"li", "p", "dt", "dd", "tr", "td", "th"}:
            current = self.stack[-1].tag
            if current == tag or (tag in {"td", "th"} and current in {"td", "th"}):
                self.stack.pop()
        node = Node(tag, attrs)
        self.stack[-1].children.append(node)
        if tag not in VOID:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.stack[-1].children.append(Node(tag, attrs))

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                return

    def handle_data(self, data):
        self.stack[-1].children.append(data)


def excluded(node):
    if node.tag in {"script", "style", "noscript", "svg", "iframe", "button", "nav", "template"}:
        return True
    if "hidden" in node.attrs:
        return True
    return bool(set(node.classes()) & {"yt-subscribe", "back-link", "post-meta"})


def raw_text(node):
    if isinstance(node, str):
        return node
    if excluded(node):
        return ""
    text = "".join(raw_text(child) for child in node.children)
    separate = node.tag in BLOCK or node.tag == "span"
    return (" " + text + " ") if separate else text


def clean(text):
    return re.sub(r"\s+", " ", text or "").strip()


def text_of(node):
    return clean(raw_text(node)) if node is not None else ""


def tag(name):
    return lambda n: n.tag == name


def valid_date(value):
    try:
        return date.fromisoformat(value).isoformat()
    except (TypeError, ValueError):
        return ""


def ensure_search_link(path, source, write):
    header = re.search(r'<header\b[^>]*class="site-header"[^>]*>.*?</header>', source, re.S)
    if not header or 'class="search-header-link"' in header.group(0):
        return False
    original = header.group(0)
    link = SEARCH_LINK
    if path.name == "search.html":
        link = link.replace('class="search-header-link"', 'class="search-header-link" aria-current="page"')
    marker = re.search(r'<a\b[^>]*class="yt-header-link"', original)
    if marker:
        changed = original[:marker.start()] + link + "\n        " + original[marker.start():]
    else:
        end = original.find("</nav>")
        if end < 0:
            return False
        end += len("</nav>")
        changed = original[:end] + "\n        " + link + original[end:]
    if write:
        path.write_text(source[:header.start()] + changed + source[header.end():], encoding="utf-8")
    return True


def build():
    sitemap = {}
    sitemap_path = ROOT / "sitemap.xml"
    if sitemap_path.exists():
        ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        for url in ET.parse(sitemap_path).getroot().findall("s:url", ns):
            loc = url.findtext("s:loc", default="", namespaces=ns)
            sitemap[loc] = url.findtext("s:lastmod", default="", namespaces=ns)

    entries = []
    for path in sorted(ROOT.glob("*.html")):
        name = path.name
        if name in EXCLUDED or re.fullmatch(r"google[0-9a-f]+\.html", name):
            continue
        parser = Parser()
        parser.feed(path.read_text(encoding="utf-8"))
        parser.close()
        doc = parser.root
        main = doc.find(tag("main"))
        if main is None:
            continue
        robots = doc.find(lambda n: n.tag == "meta" and (n.attrs.get("name") or "").lower() == "robots")
        if "data-search-exclude" in main.attrs or (robots and "noindex" in (robots.attrs.get("content") or "").lower()):
            continue

        title = re.sub(r"\s*\|\s*ExtraReach(?:\s*\(Sample\))?\s*$", "", text_of(doc.find(tag("title"))))
        title = title or text_of(main.find(tag("h1"))) or path.stem
        if name == "index.html":
            title = "ExtraReach home: " + (text_of(main.find(tag("h1"))) or title)
        meta = doc.find(lambda n: n.tag == "meta" and (n.attrs.get("name") or "").lower() == "description")
        description = clean(meta.attrs.get("content")) if meta else ""
        body = text_of(main)
        headings = clean(" ".join(text_of(h) for h in main.find_all(lambda n: n.tag in {"h1", "h2", "h3", "h4"})))

        published = ""
        if name.startswith("post-"):
            time = main.find(lambda n: n.tag == "time" and bool(valid_date(n.attrs.get("datetime"))))
            if time:
                published = valid_date(time.attrs.get("datetime"))
        canonical = doc.find(lambda n: n.tag == "link" and n.attrs.get("rel") == "canonical")
        canonical_url = canonical.attrs.get("href", "") if canonical else ""
        modified = valid_date(sitemap.get(canonical_url, ""))
        entries.append({
            "title": title,
            "url": "/" if name == "index.html" else quote(name),
            "date": published or modified,
            "dateType": "published" if published else ("updated" if modified else ""),
            "description": description,
            "headings": headings,
            "body": body,
        })
    return "[\n" + ",\n".join(json.dumps(e, ensure_ascii=False, separators=(",", ":")) for e in entries) + "\n]\n", len(entries)


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--check", action="store_true", help="Check that the index and search links are current without writing files.")
    options = args.parse_args()
    changed_headers = []
    for path in sorted(ROOT.glob("*.html")):
        if ensure_search_link(path, path.read_text(encoding="utf-8"), not options.check):
            changed_headers.append(path.name)
    content, count = build()
    if options.check:
        current = OUTPUT.read_text(encoding="utf-8") if OUTPUT.exists() else ""
        if current != content or changed_headers:
            print("Search index or header links are out of date. Run: python3 scripts/build-search-index.py")
            return 1
        print(f"Search index is current ({count} pages).")
        return 0
    OUTPUT.write_text(content, encoding="utf-8")
    for name in changed_headers:
        print(f"Added search link to {name}")
    print(f"Indexed {count} pages in search-index.json.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
