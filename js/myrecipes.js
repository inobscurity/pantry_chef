/*
 * My recipes: recipes you saved yourself from a website, with the "Save to Pantry Chef" bookmark.
 *
 * The bookmark runs on a recipe page you're reading. It reads that one page's recipe details,
 * which recipe sites publish for search engines (schema.org "Recipe", as JSON-LD), and opens
 * Pantry Chef with them in the address: …/pantry_chef/#save=<details>. The app then keeps the
 * recipe in this browser (localStorage). Nothing is collected automatically: one page, when you
 * tap the bookmark.
 */
(function (root) {
  'use strict';

  const Core = root.RecipeCore || (typeof require !== 'undefined' ? require('./core.js') : null);
  const KEY = 'pantrychef:myrecipes';

  // ---- the bookmark -----------------------------------------------------------------

  /* eslint-disable */
  // Reads the recipe on the page it runs on: the bookmark runs it on a recipe site, and so does the
  // Android app's Save button. It uses nothing from this file. Returns the details, or null.
  function extract() {
    function list(x) { return x == null ? [] : Array.isArray(x) ? x : [x]; }
    function isRecipe(o) { return o && list(o['@type']).some(function (t) { return /Recipe$/i.test(String(t)); }); }
    function find(o) {
      if (!o || typeof o !== 'object') return null;
      if (Array.isArray(o)) { for (var i = 0; i < o.length; i++) { var r = find(o[i]); if (r) return r; } return null; }
      if (isRecipe(o)) return o;
      return find(o['@graph']) || find(o.mainEntity) || find(o.mainEntityOfPage) || null;
    }
    var recipe = null;
    var scripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < scripts.length && !recipe; i++) { try { recipe = find(JSON.parse(scripts[i].textContent)); } catch (e) {} }
    function text(x) {   // plain text from text that may hold HTML; DOMParser runs no scripts
      if (x && typeof x === 'object') x = x.text || x.name || '';   // {"@type":"HowToSupply","name":…}
      var doc = new DOMParser().parseFromString(String(x == null ? '' : x), 'text/html');
      return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
    }
    function steps(x) {
      var out = [];
      list(x).forEach(function (s) {
        if (typeof s === 'string') s.split(/\n+/).forEach(function (l) { if (text(l)) out.push(text(l)); });
        else if (s && s.itemListElement) out = out.concat(steps(s.itemListElement));
        else if (s && (s.text || s.name)) out.push(text(s.text || s.name));
      });
      return out;
    }

    // The page itself, for sites whose recipe details are missing or incomplete: the lists under
    // the "Ingredients" heading, and the steps under "Method" (or "Instructions", "Directions").
    // "Ingredients", "10 Ingredients", "Ingredients (serves 4)", "What you'll need"…
    var ING = /^(?:\d+\s+)?(?:ingredients?(?:\s*\(.{0,30}\))?|what you(?:'|’)?ll need|you(?:'|’)?ll need|you will need)\s*:?$/i;
    var METHOD = /^(?:\d+\s+)?(?:method|instructions?|directions?|steps|preparation|how to make(?: it)?|to make)\s*:?$/i;
    var STOP = /^(?:notes?|tips?|recipe (?:tips?|notes?)|cook(?:'|’)?s (?:tips?|notes?)|categories|tags|nutrition|serving suggestions?|you might also like|related|share|reviews?|comments?|equipment|shop the|products?)\b/i;
    function label(el) { return (el.textContent || '').replace(/\s+/g, ' ').trim(); }
    function headings(re) {
      var found = [];
      var all = document.querySelectorAll('h1,h2,h3,h4,h5,h6,strong,b,p,span,div,button,summary,dt,th,li,a');
      for (var k = 0; k < all.length; k++) {
        var t = label(all[k]);
        if (t.length < 40 && re.test(t) && !all[k].closest('nav,header,footer')) found.push(all[k]);
      }
      // The innermost element holding the word, not every element around it.
      return found.filter(function (el) { return !found.some(function (o) { return o !== el && el.contains(o); }); });
    }
    function after(a, b) { return !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); }
    function isHeading(el) { var t = label(el); return t.length < 40 && (ING.test(t) || METHOD.test(t) || STOP.test(t)); }
    // Items that follow `start`, up to the next of the other headings.
    function itemsAfter(start, stops, tags) {
      var all = document.querySelectorAll(tags);
      var out = [];
      for (var k = 0; k < all.length; k++) {
        var el = all[k];
        if (!after(start, el) || start.contains(el) || el.closest('nav,header,footer')) continue;
        if (stops.some(function (s) { return after(s, el) || s === el; })) break;
        if (isHeading(el)) continue;
        if (tags === 'p' && el.closest('li')) continue;
        var t = label(el).replace(/^step\s*\d+\s*[.:)-]?\s*/i, '');
        if (t && t.length < 1500 && !/^\d+$/.test(t)) out.push(t);
      }
      return out;
    }
    // The text lines after `start` (the innermost elements holding text), up to the next heading.
    function linesAfter(start, stops) {
      var all = document.querySelectorAll('p,div,td,dd,label');
      var out = [];
      for (var k = 0; k < all.length && out.length < 60; k++) {
        var el = all[k];
        if (!after(start, el) || start.contains(el) || el.closest('nav,header,footer,script,style,button,a')) continue;
        if (stops.some(function (s) { return after(s, el) || s === el || el.contains(s); })) break;
        if (el.querySelector('p,div,td,dd,li,ul,ol,table,h1,h2,h3,h4,h5,h6')) continue;   // not the innermost line
        var t = label(el);
        if (!t || t.length > 200 || isHeading(el) || out.indexOf(t) >= 0) continue;
        out.push(t);
      }
      return out;
    }
    function fromPage() {
      var ing = headings(ING)[0];
      if (!ing) return null;
      var others = headings(METHOD).concat(headings(STOP)).filter(function (h) { return after(ing, h); })
        .sort(function (a, b) { return after(a, b) ? -1 : 1; });
      var ingredients = itemsAfter(ing, others.slice(0, 1), 'li');
      var method = headings(METHOD).filter(function (h) { return after(ing, h); })[0];
      // Tabs: "Ingredients | Method" side by side, then the two lists (one may be hidden).
      if (!ingredients.length && method) {
        var lists = [].slice.call(document.querySelectorAll('ul,ol')).filter(function (l) {
          return after(method, l) && !l.closest('nav,header,footer') && !l.parentElement.closest('ul,ol');
        });
        if (lists.length) {
          var lis = function (l) { return [].slice.call(l.querySelectorAll('li')).map(label).filter(Boolean); };
          return { i: lis(lists[0]).slice(0, 60), s: lists[1] ? lis(lists[1]).slice(0, 40) : [] };
        }
      }
      // Ingredients written as lines of text rather than a list ("500g berries" in a <p> or <div>).
      if (!ingredients.length) ingredients = linesAfter(ing, others.slice(0, 1));
      var methodSteps = [];
      if (method) {
        var stops = headings(STOP).filter(function (h) { return after(method, h); });
        methodSteps = itemsAfter(method, stops.slice(0, 1), 'li');
        if (!methodSteps.length) methodSteps = itemsAfter(method, stops.slice(0, 1), 'p');
      }
      return { i: ingredients.slice(0, 60), s: methodSteps.slice(0, 40) };
    }

    var page = null;
    if (!recipe || !list(recipe.recipeIngredient || recipe.ingredients).map(text).filter(Boolean).length
        || !steps(recipe.recipeInstructions).length) {
      try { page = fromPage(); } catch (e) { page = null; }
    }
    if (!recipe && !(page && page.i.length >= 2)) return null;
    recipe = recipe || {};
    function image(x) { x = list(x)[0]; return typeof x === 'string' ? x : (x && (x.url || x.contentUrl)) || ''; }
    function meta(name) { var m = document.querySelector('meta[property="' + name + '"],meta[name="' + name + '"]'); return m ? m.getAttribute('content') || '' : ''; }
    var h1 = document.querySelector('h1');
    var ings = list(recipe.recipeIngredient || recipe.ingredients).map(text).filter(Boolean);
    var method = steps(recipe.recipeInstructions);
    return {
      n: text(recipe.name) || (h1 ? label(h1) : '') || meta('og:title') || document.title,
      i: ings.length ? ings : (page ? page.i : []),
      s: method.length ? method : (page ? page.s : []),
      p: image(recipe.image) || meta('og:image'),
      u: location.href.split('#')[0],
      h: location.hostname.replace(/^www\./, ''),
      c: list(recipe.recipeCategory).map(text).join(', '),
      y: text(list(recipe.recipeYield)[0]),
      t: text(recipe.totalTime),
    };
  }
  /* eslint-enable */

  // The bookmark's address (a javascript: link): read the page, then open Pantry Chef at `appUrl`.
  function bookmarkHref(appUrl) {
    const code = '(function () { var d = (' + extract.toString() + ')();'
      + " if (!d) { alert('Pantry Chef: no recipe found on this page.'); return; }"
      + ' var url = ' + JSON.stringify(appUrl) + " + '#save=' + encodeURIComponent(JSON.stringify(d));"
      + " var w = window.open(url, '_blank'); if (!w) location.href = url; })()";
    return 'javascript:' + encodeURIComponent(code);
  }

  // For the Android app's Save button: code that reads the page and gives back the details as
  // JSON text ('' if there's no recipe).
  function extractorCode() {
    return '(function () { var d = (' + extract.toString() + ')(); return d ? JSON.stringify(d) : \'\'; })()';
  }

  // ---- saved recipes ----------------------------------------------------------------

  // Saved recipes live in IndexedDB where it's available (js/store.js): localStorage holds only ~5 MB.
  const defaultStorage = () => (root.PantryStore && root.PantryStore.storage) || root.localStorage;

  function load(storage) {
    try {
      const list = JSON.parse((storage || defaultStorage()).getItem(KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (_) { return []; }
  }

  function store(list, storage) {
    try { (storage || defaultStorage()).setItem(KEY, JSON.stringify(list)); return true; } catch (_) { return false; }
  }

  const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : '');
  const short = (s, n) => String(s == null ? '' : s).slice(0, n);

  // "PT1H30M" → "1 hr 30 min"
  function duration(iso) {
    const m = String(iso || '').match(/^P(?:\d+D)?T?(?:(\d+)H)?(?:(\d+)M)?/i);
    if (!m || (!m[1] && !m[2])) return /^P/i.test(String(iso || '')) ? '' : short(iso, 30);
    return [m[1] ? `${Number(m[1])} hr` : '', m[2] ? `${Number(m[2])} min` : ''].filter(Boolean).join(' ');
  }

  /*
   * Checks and tidies what the bookmark sent (it comes from another website), and saves it.
   * Returns the saved recipe, or null if it isn't a usable recipe. Saving the same page again
   * replaces the earlier copy.
   */
  // Why the last save failed: 'no-ingredients', 'no-name' or 'storage'.
  let lastError = '';

  function save(details, { storage, parseIngredient } = {}) {
    lastError = '';
    if (!details || typeof details !== 'object') { lastError = 'no-name'; return null; }
    const name = short(details.n, 150).trim();
    const lines = Array.isArray(details.i) ? details.i.slice(0, 60).map((x) => short(x, 200).trim()).filter(Boolean) : [];
    if (!name) { lastError = 'no-name'; return null; }
    if (!lines.length) { lastError = 'no-ingredients'; return null; }
    const parse = parseIngredient || ((line) => ({ name: line, measure: '' }));
    const url = safeUrl(details.u);
    const recipe = {
      id: 'my-' + (url || name).replace(/[^a-z0-9]+/gi, '-').slice(-60).replace(/^-|-$/g, '').toLowerCase(),
      name,
      ingredients: lines.map((line) => parse(line) || { name: line, measure: '' }),
      steps: Array.isArray(details.s) ? details.s.slice(0, 60).map((x) => short(x, 1200).trim()).filter(Boolean) : [],
      image: safeUrl(details.p),
      url,
      site: short(details.h, 80),
      category: short(details.c, 80),
      serves: short(details.y, 40),
      time: duration(details.t),
      saved: new Date().toISOString(),
    };
    const list = load(storage).filter((r) => r.id !== recipe.id);
    list.unshift(recipe);
    if (store(list, storage)) return recipe;
    lastError = 'storage';
    return null;
  }

  function remove(id, storage) {
    store(load(storage).filter((r) => r.id !== id), storage);
  }

  // A recipe site's list often ends with a garnish section ("Cream for drizzling", "Finely
  // chopped parsley", "Garlic bread for dunking"), but the heading is lost. Lines at the end
  // with no amount, in a run that includes a garnish or "to serve" line, are taken as garnish.
  function markGarnish(ingredients) {
    const out = ingredients.map((ing) => Object.assign({}, ing));
    let start = out.length;
    while (start > 0 && !String(out[start - 1].measure || '').trim()) start--;
    const tail = out.slice(start);
    if (tail.length && tail.length < out.length && tail.some((ing) => Core.isOptional(ing))) {
      tail.forEach((ing) => { ing.optional = true; });
    }
    return out;
  }

  function toRecipe(r) {
    return {
      id: r.id,
      dedupeKey: 'my|' + Core.normalize(r.name),
      sourceName: r.site ? `My recipes · ${r.site}` : 'My recipes',
      sourceGroup: 'My recipes',
      name: r.name,
      image: r.image,
      thumb: r.image,
      area: '',
      category: r.time ? `Takes ${r.time}` : '',
      tags: r.serves ? [`Serves ${r.serves.replace(/^serves\s*/i, '')}`] : [],
      courseHint: Core.courseFromLabel(r.category),
      source: r.url,
      sourceLabel: r.site ? `Open on ${r.site} ↗` : 'Original recipe ↗',
      youtube: '',
      credit: r.site ? { text: `Saved by you from ${r.site}.`, licence: 'for your own use', licenceUrl: '' } : null,
      steps: r.steps,
      ingredients: markGarnish(r.ingredients),
      complete: true,
    };
  }

  function all(storage) {
    return load(storage).map(toRecipe);
  }

  // Saved recipes that use at least one of your main ingredients.
  async function findRecipes(mains, { storage } = {}) {
    return all(storage).filter((r) => r.ingredients.some((ing) => mains.some((m) => Core.ingredientMatches(m, ing.name))));
  }

  // ---- backup -----------------------------------------------------------------------

  // Your saved recipes as they're stored, for a backup.
  function exportAll(storage) {
    return load(storage);
  }

  // A saved recipe from a backup, checked and tidied (a backup is a file anyone could edit), or null.
  function clean(r) {
    if (!r || typeof r !== 'object') return null;
    const id = String(r.id || '');
    const name = short(r.name, 150).trim();
    if (!/^my-[a-z0-9-]{1,80}$/.test(id) || !name || !Array.isArray(r.ingredients)) return null;
    const ingredients = r.ingredients.slice(0, 60)
      .map((i) => (i && typeof i === 'object' ? { name: short(i.name, 200).trim(), measure: short(i.measure, 60).trim() } : null))
      .filter((i) => i && i.name);
    if (!ingredients.length) return null;
    return {
      id, name, ingredients,
      steps: Array.isArray(r.steps) ? r.steps.slice(0, 60).map((s) => short(s, 1200).trim()).filter(Boolean) : [],
      image: safeUrl(r.image), url: safeUrl(r.url), site: short(r.site, 80), category: short(r.category, 80),
      serves: short(r.serves, 40), time: short(r.time, 30),
      saved: /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(String(r.saved || '')) ? r.saved : new Date().toISOString(),
    };
  }

  /*
   * Adds the recipes in a backup to the ones saved here. Nothing is deleted: a recipe already
   * here is replaced only by a copy saved more recently. Returns { added, updated, skipped }.
   */
  function importAll(list, storage) {
    const mine = load(storage);
    const at = new Map(mine.map((r, i) => [r.id, i]));
    let added = 0; let updated = 0; let skipped = 0;
    for (const raw of Array.isArray(list) ? list : []) {
      const r = clean(raw);
      if (!r) { skipped++; continue; }
      if (!at.has(r.id)) { at.set(r.id, mine.length); mine.push(r); added++; continue; }
      const i = at.get(r.id);
      if (String(r.saved) > String(mine[i].saved || '')) { mine[i] = r; updated++; }
    }
    if (!store(mine, storage)) throw new Error("There isn't room on this device to keep them all.");
    return { added, updated, skipped };
  }

  const api = { bookmarkHref, extractorCode, save, remove, all, findRecipes, exportAll, importAll, lastError: () => lastError, _internal: { extract, duration, load, markGarnish, clean } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MyRecipes = api;
})(typeof self !== 'undefined' ? self : this);
