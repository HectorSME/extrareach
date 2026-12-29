(function () {
  'use strict';
  var form = document.getElementById('search-form');
  var input = document.getElementById('search-query');
  var status = document.getElementById('search-status');
  var results = document.getElementById('search-results');
  var pages = null;
  var loading = null;
  var timer = null;

  function normalizeChar(ch) {
    var n = ch.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
    return n.replace(/[\u2010-\u2015-]/g, ' ').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');
  }

  function normalize(text) {
    return normalizeChar(String(text || '')).replace(/\s+/g, ' ').trim();
  }

  function mapped(text) {
    var value = '';
    var starts = [];
    var ends = [];
    for (var i = 0; i < text.length;) {
      var ch = String.fromCodePoint(text.codePointAt(i));
      var n = normalizeChar(ch);
      // Collapse runs of whitespace while retaining original offsets.
      for (var j = 0; j < n.length; j++) {
        var c = n[j];
        if (/\s/.test(c)) {
          c = ' ';
          if (value.endsWith(' ')) {
            ends[ends.length - 1] = i + ch.length;
            continue;
          }
        }
        value += c;
        starts.push(i);
        ends.push(i + ch.length);
      }
      i += ch.length;
    }
    return { value: value, starts: starts, ends: ends };
  }

  function parsePlainWords(query) {
    var seen = new Set();
    return normalize(query).split(' ').map(function (term) {
      return term.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    }).filter(function (term) {
      if (!term || seen.has(term)) return false;
      seen.add(term);
      return true;
    });
  }

  function trimPhrase(text) {
    return text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  }

  // Parse operators before normalizing, because normalization turns hyphens into spaces.
  function parseSearch(query) {
    query = String(query || '');
    var terms = [], excluded = [], quoted = [];
    var special = false;
    var i = 0;
    function isQuote(c) { return c === '"' || c === '“' || c === '”'; }
    function add(list, value) {
      if (value && list.indexOf(value) === -1) list.push(value);
    }

    while (i < query.length) {
      if (/\s/.test(query[i])) { i++; continue; }
      var negative = false;
      var first = query[i];
      var next = query[i + 1];
      if (/[-‐-―−]/.test(first) && next && !/\s/.test(next)) {
        var nextChar = String.fromCodePoint(query.codePointAt(i + 1));
        if (isQuote(next) || /[\p{L}\p{N}]/u.test(nextChar)) {
          negative = true;
          special = true;
          i++;
        }
      }

      if (isQuote(query[i])) {
        special = true;
        i++;
        var start = i;
        // An unfinished quote searches the remaining text as a phrase while typing.
        while (i < query.length && !isQuote(query[i])) i++;
        var phrase = trimPhrase(normalize(query.slice(start, i)));
        if (i < query.length) i++;
        if (negative) add(excluded, phrase);
        else {
          add(terms, phrase);
          add(quoted, phrase);
        }
        continue;
      }

      var wordStart = i;
      while (i < query.length && !/\s/.test(query[i]) && !isQuote(query[i])) i++;
      var word = query.slice(wordStart, i);
      if (negative) add(excluded, trimPhrase(normalize(word)));
      else parsePlainWords(word).forEach(function (term) { add(terms, term); });
    }

    if (!special) terms = parsePlainWords(query);
    return { terms: terms, excluded: excluded, quoted: quoted, special: special };
  }

  function parseQuery(query) {
    return parseSearch(query).terms;
  }

  function containsPhrase(fields, phrase) {
    return fields.parts.some(function (part) { return part.indexOf(phrase) !== -1; });
  }

  function isWordChar(ch) {
    return !!ch && /[\p{L}\p{N}]/u.test(ch);
  }

  function wholeWord(text, term) {
    var at = text.indexOf(term);
    while (at !== -1) {
      if (!isWordChar(text[at - 1]) && !isWordChar(text[at + term.length])) return true;
      at = text.indexOf(term, at + 1);
    }
    return false;
  }

  function occurrences(text, term) {
    var count = 0;
    var at = text.indexOf(term);
    while (at !== -1 && count < 5) {
      count++;
      at = text.indexOf(term, at + term.length);
    }
    return count;
  }

  function search(query) {
    var parsed = parseSearch(query);
    var terms = parsed.terms;
    if (!terms.length) return [];
    var phrase = terms.length > 1 ? (parsed.special ? terms.join(' ') : normalize(query)).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') : terms[0];
    var found = [];
    pages.forEach(function (page) {
      var f = page.fields;
      var score = 0;
      var titleMatches = 0;
      for (var x = 0; x < parsed.excluded.length; x++) {
        var exclusion = parsed.excluded[x];
        if (exclusion.indexOf(' ') !== -1 ? containsPhrase(f, exclusion) : f.all.indexOf(exclusion) !== -1) return;
      }
      for (var i = 0; i < terms.length; i++) {
        var term = terms[i];
        if (parsed.quoted.indexOf(term) !== -1) {
          if (!containsPhrase(f, term)) return;
        } else if (f.all.indexOf(term) === -1) return;
        if (f.title.indexOf(term) !== -1) {
          titleMatches++;
          score += 100 + (wholeWord(f.title, term) ? 30 : 0);
        }
        if (f.headings.indexOf(term) !== -1) score += 25 + (wholeWord(f.headings, term) ? 8 : 0);
        if (f.description.indexOf(term) !== -1) score += 35 + (wholeWord(f.description, term) ? 10 : 0);
        if (f.body.indexOf(term) !== -1) score += 8 + occurrences(f.body, term) * 2 + (wholeWord(f.body, term) ? 4 : 0);
        // A topic named in a post's filename is usually the main subject.
        if (page.data.url !== '/' && f.slug.split(' ').indexOf(term) !== -1) score += 45;
      }
      if (terms.length > 1) {
        if (f.title.indexOf(phrase) !== -1) score += 120;
        if (f.description.indexOf(phrase) !== -1) score += 30;
        if (f.body.indexOf(phrase) !== -1) score += 20;
      }
      // Listing pages repeat summaries of individual posts.
      if (page.data.url === '/' || page.data.url === 'journal.html') score *= 0.55;
      found.push({ page: page.data, score: score, titleMatches: titleMatches });
    });
    found.sort(function (a, b) {
      return (b.titleMatches - a.titleMatches) ||
        (b.score - a.score) ||
        b.page.date.localeCompare(a.page.date) ||
        a.page.url.localeCompare(b.page.url);
    });
    return found;
  }

  function ranges(text, terms) {
    var m = mapped(text);
    var out = [];
    terms.forEach(function (term) {
      var at = m.value.indexOf(term);
      while (at !== -1) {
        out.push({ start: m.starts[at], end: m.ends[at + term.length - 1], term: term });
        at = m.value.indexOf(term, at + term.length);
      }
    });
    out.sort(function (a, b) { return a.start - b.start || b.end - a.end; });
    return out;
  }

  function snippet(page, terms, query) {
    var quoted = parseSearch(query).quoted;
    var sources = [page.body, page.description];
    var text = '';
    var hits = [];
    for (var i = 0; i < sources.length; i++) {
      if (!sources[i]) continue;
      hits = ranges(sources[i], terms);
      if (hits.length) { text = sources[i]; break; }
    }
    if (quoted.length) {
      var phraseFound = false;
      for (var n = 0; n < sources.length && !phraseFound; n++) {
        if (sources[n]) {
          var phraseHits = ranges(sources[n], quoted);
          if (phraseHits.length) {
            text = sources[n];
            hits = ranges(text, terms);
            phraseFound = true;
          }
        }
      }
    }
    if (!text) text = page.description || page.body;
    var width = 210;
    if (text.length <= width) return text;

    var start = 0;
    var best = -1;
    var phrase = terms.join(' ');
    for (var j = 0; j < hits.length; j++) {
      var candidate = Math.max(0, hits[j].start - 55);
      var distinct = new Set();
      for (var k = j; k < hits.length && hits[k].end <= candidate + width; k++) distinct.add(hits[k].term);
      var windowText = text.slice(candidate, candidate + width);
      var score = distinct.size * 10 + (normalize(windowText).indexOf(phrase) !== -1 ? 8 : 0);
      quoted.forEach(function (q) {
        if (distinct.has(q)) score += 20;
      });
      if (score > best) { best = score; start = candidate; }
    }
    start = Math.min(start, Math.max(0, text.length - width));
    var end = Math.min(text.length, start + width);
    if (start > 0 && text[start - 1] !== ' ') {
      var nextSpace = text.indexOf(' ', start);
      if (nextSpace !== -1 && nextSpace < end) start = nextSpace + 1;
    }
    if (end < text.length && text[end] !== ' ') {
      var previousSpace = text.lastIndexOf(' ', end);
      if (previousSpace > start) end = previousSpace;
    }
    return (start > 0 ? '…' : '') + text.slice(start, end).trim() + (end < text.length ? '…' : '');
  }

  function appendHighlighted(element, text, terms) {
    var hits = ranges(text, terms);
    var merged = [];
    hits.forEach(function (hit) {
      var last = merged[merged.length - 1];
      if (last && hit.start <= last.end) last.end = Math.max(last.end, hit.end);
      else merged.push({ start: hit.start, end: hit.end });
    });
    var pos = 0;
    merged.forEach(function (hit) {
      element.appendChild(document.createTextNode(text.slice(pos, hit.start)));
      var mark = document.createElement('mark');
      mark.textContent = text.slice(hit.start, hit.end);
      element.appendChild(mark);
      pos = hit.end;
    });
    element.appendChild(document.createTextNode(text.slice(pos)));
  }

  function render(list, terms, query) {
    var fragment = document.createDocumentFragment();
    list.forEach(function (item) {
      var page = item.page || item;
      var li = document.createElement('li');
      li.className = 'search-result';
      var h = document.createElement('h2');
      var a = document.createElement('a');
      a.href = page.url;
      appendHighlighted(a, page.title, terms);
      h.appendChild(a);
      li.appendChild(h);
      if (page.date) {
        var meta = document.createElement('p');
        meta.className = 'search-date';
        if (page.dateType === 'updated') meta.appendChild(document.createTextNode('Updated '));
        var time = document.createElement('time');
        time.dateTime = page.date;
        time.textContent = new Intl.DateTimeFormat('en-US', {
          year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC'
        }).format(new Date(page.date + 'T00:00:00Z'));
        meta.appendChild(time);
        li.appendChild(meta);
      }
      var p = document.createElement('p');
      p.className = 'search-snippet';
      appendHighlighted(p, terms.length ? snippet(page, terms, query) : (page.description || snippet(page, [], '')), terms);
      li.appendChild(p);
      fragment.appendChild(li);
    });
    results.replaceChildren(fragment);
  }

  function renderEmpty() {
    results.replaceChildren();
    var li = document.createElement('li');
    li.className = 'search-result search-empty';
    var p = document.createElement('p');
    p.textContent = 'No pages matched your search. Try fewer or different keywords, such as ';
    ['solar', 'Phius', 'heat pump'].forEach(function (word, i) {
      if (i) p.appendChild(document.createTextNode(i === 2 ? ', or ' : ', '));
      var a = document.createElement('a');
      a.href = 'search.html?q=' + encodeURIComponent(word);
      a.textContent = word;
      a.addEventListener('click', function (event) {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        input.value = word;
        syncUrl(true);
        update();
      });
      p.appendChild(a);
    });
    p.appendChild(document.createTextNode(', or browse the '));
    var journal = document.createElement('a');
    journal.href = 'journal.html';
    journal.textContent = 'Build Journal';
    p.appendChild(journal);
    p.appendChild(document.createTextNode('.'));
    li.appendChild(p);
    results.appendChild(li);
  }

  function update() {
    clearTimeout(timer);
    if (!pages) return;
    var query = input.value.trim();
    var parsed = parseSearch(query);
    var terms = parsed.terms;
    if (!terms.length && parsed.excluded.length) {
      results.replaceChildren();
      status.textContent = 'Add a word or phrase to search for.';
      var li = document.createElement('li');
      li.className = 'search-result search-empty';
      var hint = document.createElement('p');
      hint.textContent = 'Words or phrases starting with a minus only hide results. Try adding something to look for, such as solar -battery.';
      li.appendChild(hint);
      results.appendChild(li);
      return;
    }
    if (!terms.length) {
      var recent = pages.map(function (p) { return p.data; })
        .filter(function (p) { return p.dateType === 'published'; })
        .sort(function (a, b) { return b.date.localeCompare(a.date); })
        .slice(0, 3);
      status.textContent = 'Search ' + pages.length + ' pages. Recent posts are shown below.';
      render(recent, [], '');
      return;
    }
    var found = search(query);
    if (!found.length) {
      status.textContent = 'No results for “' + query + '”.';
      renderEmpty();
      return;
    }
    status.textContent = found.length + (found.length === 1 ? ' result' : ' results') + ' for “' + query + '”.';
    render(found, terms, query);
  }

  function syncUrl(push) {
    var url = new URL(window.location.href);
    var query = input.value.trim();
    if (query) url.searchParams.set('q', query);
    else url.searchParams.delete('q');
    if (url.href === window.location.href) return;
    try {
      window.history[push ? 'pushState' : 'replaceState'](null, '', url);
    } catch (error) {
      // The search still works if the browser prevents changing the URL.
    }
  }

  function load() {
    if (pages) return Promise.resolve();
    if (loading) return loading;
    status.textContent = 'Loading search…';
    results.replaceChildren();
    loading = fetch('search-index.json').then(function (response) {
      if (!response.ok) throw new Error('Search index unavailable');
      return response.json();
    }).then(function (data) {
      pages = data.map(function (page) {
        var fields = {
          title: normalize(page.title),
          description: normalize(page.description),
          headings: normalize(page.headings),
          body: normalize(page.body)
        };
        fields.slug = normalize(decodeURIComponent(page.url).replace(/\.html$/, ''));
        fields.parts = [fields.title, fields.description, fields.headings, fields.body];
        fields.all = [fields.title, fields.description, fields.headings, fields.body, fields.slug].join(' ');
        return { data: page, fields: fields };
      });
      update();
    }).catch(function () {
      status.textContent = 'Sorry, search could not load. Check your connection and try again.';
      results.replaceChildren();
      var li = document.createElement('li');
      li.className = 'search-result';
      var retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'btn btn-primary';
      retry.textContent = 'Try again';
      retry.addEventListener('click', load);
      li.appendChild(retry);
      var p = document.createElement('p');
      var a = document.createElement('a');
      a.href = 'journal.html';
      a.textContent = 'Browse the Build Journal';
      p.appendChild(a);
      li.appendChild(p);
      results.appendChild(li);
    }).finally(function () {
      loading = null;
    });
    return loading;
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    syncUrl(true);
    if (pages) update();
    else load();
  });

  input.addEventListener('input', function () {
    syncUrl(false);
    clearTimeout(timer);
    timer = setTimeout(update, 120);
  });

  input.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && input.value) {
      event.preventDefault();
      input.value = '';
      syncUrl(false);
      update();
    } else if (event.key === 'ArrowDown') {
      var first = results.querySelector('a');
      if (first) {
        event.preventDefault();
        update();
        first = results.querySelector('a');
        if (first) first.focus();
      }
    }
  });

  window.addEventListener('popstate', function () {
    input.value = new URLSearchParams(window.location.search).get('q') || '';
    update();
  });
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) {
      input.value = new URLSearchParams(window.location.search).get('q') || '';
      update();
    }
  });

  input.value = new URLSearchParams(window.location.search).get('q') || '';
  load();
})();
