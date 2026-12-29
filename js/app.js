/* Screens and interaction for the recipe finder. */
(function () {
  'use strict';

  const Core = window.RecipeCore;
  const $ = (id) => document.getElementById(id);
  const SHOW_PER_GROUP = 12;

  const state = {
    pantry: load('pantry', []),
    basics: load('basics', Core.DEFAULT_BASICS.slice()),
    spoonKey: load('spoonKey', ''),
    main: load('main', ''),  // the ingredient chosen as the main one; only recipes using it are shown
    courses: load('courses', Core.DEFAULT_COURSES.slice()), // which courses are shown: mains and soups at first
    // How each group is sorted and filtered (kept between visits).
    view: Object.assign({ sort: 'best', sources: [], favouritesOnly: false, methodOnly: false, include: '', exclude: '' }, load('view', {})),
    recipes: [],   // recipes from the last search, from every source
    groups: [],
    found: [],     // per source: { name, count } or { name, error }
    notices: [],
    searched: false,
    stale: false,  // ingredients changed since the last search
  };

  // The old on/off switch for basics: off meant no basics.
  if (load('staples', true) === false && load('basics', null) === null) state.basics = [];

  // ---- small helpers ----------------------------------------------------------------

  // My recipes and Favourites are kept in IndexedDB (js/store.js); the rest in localStorage.
  const storage = () => window.PantryStore ? window.PantryStore.storage : localStorage;

  function load(key, fallback) {
    try {
      const v = storage().getItem('pantrychef:' + key);
      return v == null ? fallback : JSON.parse(v);
    } catch (_) { return fallback; }
  }
  function save(key, value) {
    try { storage().setItem('pantrychef:' + key, JSON.stringify(value)); return true; } catch (_) { return false; }
  }
  function forget(key) {
    try { storage().removeItem('pantrychef:' + key); } catch (_) { /* ignore */ }
  }

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      node.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  function plural(n, word) { return `${n} ${word}${n === 1 ? '' : 's'}`; }

  function listText(items) {
    const names = items.map((i) => Core.shortName(i.name).toLowerCase());
    if (names.length <= 1) return names.join('');
    return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  }

  function splitList(text) {
    return text.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
  }

  function chipList(items, onRemove, label) {
    return items.map((name, i) =>
      el('li', null, name,
        el('button', { type: 'button', 'aria-label': `Remove ${name}${label}`, onclick: () => onRemove(i) }, '×')));
  }

  // A recipe photo, or the app's pot when a source has none.
  function picture(src, alt, cls) {
    if (!src) return el('div', { class: 'no-photo ' + (cls || ''), role: 'img', 'aria-label': alt || 'No photo' });
    return el('img', {
      src, alt: alt || '', loading: 'lazy', class: cls || null,
      onerror: (e) => e.target.replaceWith(el('div', { class: 'no-photo ' + (cls || '') })),
    });
  }

  // ---- recipe sources ---------------------------------------------------------------

  function renderSources() {
    const on = !!state.spoonKey;
    $('sources-summary').textContent = on ? '7 sources, including Spoonacular' : '6 free sources';
    $('spoon-key').value = '';
    $('spoon-key').placeholder = on ? 'Key saved in this browser' : 'Paste your Spoonacular API key';
    $('remove-key').hidden = !on;
  }

  function saveKey() {
    const key = $('spoon-key').value.trim();
    if (!key) return;
    state.spoonKey = key;
    save('spoonKey', key);
    renderSources();
    $('key-msg').textContent = 'Saved. Spoonacular will be searched too.';
  }

  function removeKey() {
    state.spoonKey = '';
    forget('spoonKey');
    renderSources();
    $('key-msg').textContent = 'Removed. Spoonacular will no longer be searched.';
  }

  // ---- my recipes (saved with the bookmark) ------------------------------------------

  // The bookmark opens Pantry Chef as …#save=<recipe details>. Save it, then show it.
  function receiveSavedRecipe() {
    const m = location.hash.match(/^#save=(.+)$/);
    if (!m) return;
    let details = null;
    try { details = JSON.parse(decodeURIComponent(m[1])); } catch (_) { details = null; }
    const saved = details && window.MyRecipes.save(details, { parseIngredient: window.Wikibooks._internal.parseIngredient });
    history.replaceState(null, '', location.pathname);
    if (saved) {
      $('save-msg').textContent = `Saved “${saved.name}” to My recipes.`;
      location.hash = 'recipe/' + encodeURIComponent(saved.id);
    } else {
      $('save-msg').textContent = "That page's recipe couldn't be saved: it had no ingredient list.";
    }
    $('my-recipes').open = true;
  }

  const SAVE_ERRORS = {
    'no-ingredients': "No ingredient list was found on this page. If the ingredients are there, send Claude a screenshot of them.",
    'no-name': 'No recipe was found on this page.',
    storage: "This device's storage for Pantry Chef is full. Export a backup, then remove some saved recipes or favourites.",
  };

  // The Android app's Save button calls this with what it read from the recipe page. It answers
  // true, or the reason it couldn't save (from app version 6, the app shows that reason).
  window.PantryChefSave = (details) => {
    const saved = window.MyRecipes.save(details, { parseIngredient: window.Wikibooks._internal.parseIngredient });
    const why = saved ? '' : (SAVE_ERRORS[window.MyRecipes.lastError()] || "That recipe couldn't be saved.");
    $('save-msg').textContent = saved ? `Saved “${saved.name}” to My recipes.` : why;
    renderMyRecipes();
    if (saved) location.hash = 'recipe/' + encodeURIComponent(saved.id);
    return saved ? true : why;
  };

  // "Add from a web address": in the Android app, the page is opened in its browser and saved
  // as soon as it loads. A web page can't read another site's page itself (browsers don't allow
  // it), so in a browser the page opens in a new tab, to save with the bookmark.
  function addFromUrl() {
    let url = $('add-url').value.trim();
    if (/\s/.test(url)) url = '';
    if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
    try { const u = new URL(url); url = u.hostname.includes('.') ? u.href : ''; } catch (_) { url = ''; }
    if (!url) { $('save-msg').textContent = "That doesn't look like a web address."; return; }
    $('add-url').value = '';
    const android = window.PantryChefAndroid;
    if (android && typeof android.saveFromUrl === 'function') {
      $('save-msg').textContent = 'Opening the page to save its recipe…';
      android.saveFromUrl(url);
    } else if (android) {
      $('save-msg').textContent = 'Tap Save to Pantry Chef at the bottom of the page. (The newest version of the app saves it for you.)';
      android.openBrowser(url);
    } else {
      $('save-msg').textContent = 'The page has opened in a new tab: tap your Save to Pantry Chef bookmark there.';
      window.open(url, '_blank', 'noopener');
    }
  }
  $('add-url-btn').addEventListener('click', addFromUrl);
  // Enter in this box adds the address, not an ingredient (it sits inside the ingredients form).
  $('add-url').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addFromUrl(); } });

  // In the Android app, links to other sites open in the app's own browser, which has the Save
  // button, instead of leaving the app.
  document.addEventListener('click', (e) => {
    if (!window.PantryChefAndroid) return;
    const a = e.target.closest && e.target.closest('a[target="_blank"]');
    if (!a || !/^https?:/i.test(a.href)) return;
    e.preventDefault();
    window.PantryChefAndroid.openBrowser(a.href);
  });

  // ---- favourites -------------------------------------------------------------------
  // A copy of each favourite recipe is kept (in this browser), so it opens without a search.

  const favourites = () => load('favourites', []);
  const isFavourite = (id) => favourites().some((r) => r.id === id);

  function toggleFavourite(recipe) {
    const list = favourites();
    const at = list.findIndex((r) => r.id === recipe.id);
    if (at >= 0) list.splice(at, 1);
    else list.unshift(Object.assign({}, recipe, { favouritedAt: new Date().toISOString() }));
    save('favourites', list);
    renderFavourites();
    return at < 0;
  }

  function renderFavourites() {
    const list = favourites();
    $('fav-summary').textContent = list.length ? `${list.length} saved` : 'none yet';
    $('fav-list').replaceChildren(...list.map((r) => el('li', null,
      el('a', { href: '#recipe/' + encodeURIComponent(r.id) }, r.name),
      el('span', { class: 'meta' }, ' · ' + String(r.sourceName || '').replace(/^My recipes · /, '')),
      el('button', {
        type: 'button',
        'aria-label': `Remove ${r.name} from favourites`,
        onclick: () => {
          toggleFavourite(r);
          if (state.searched) renderResults();
        },
      }, '×'))));
  }

  // ---- backup: export and import -----------------------------------------------------
  // One piece of text (JSON) holding My recipes, Favourites, your ingredients and basics.

  const safeHref = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u).slice(0, 2000) : '');
  const str = (x, n) => String(x == null ? '' : x).slice(0, n);

  // A favourite from a backup, keeping only what the app uses, checked (a backup can be edited).
  function cleanFavourite(r) {
    if (!r || typeof r !== 'object' || !/^[A-Za-z0-9_.:-]{1,200}$/.test(String(r.id || '')) || !r.name || !Array.isArray(r.ingredients)) return null;
    const links = {};
    if (r.links && typeof r.links === 'object') {
      for (const [k, v] of Object.entries(r.links).slice(0, 50)) {
        if (/^\d+$/.test(k) && v && /^[A-Za-z0-9_.:-]{1,200}$/.test(String(v.id || ''))) links[k] = { id: String(v.id), name: str(v.name, 150) };
      }
    }
    return {
      id: String(r.id), name: str(r.name, 150), dedupeKey: str(r.dedupeKey, 200),
      sourceName: str(r.sourceName, 150), sourceGroup: str(r.sourceGroup, 60),
      source: safeHref(r.source), sourceLabel: str(r.sourceLabel, 80), image: safeHref(r.image), thumb: safeHref(r.thumb),
      area: str(r.area, 120), category: str(r.category, 80), tags: Array.isArray(r.tags) ? r.tags.slice(0, 10).map((t) => str(t, 60)) : [],
      courseHint: str(r.courseHint, 20), note: str(r.note, 600), methodOn: str(r.methodOn, 80), youtube: safeHref(r.youtube),
      steps: Array.isArray(r.steps) ? r.steps.slice(0, 60).map((s) => str(s, 2000)) : [],
      links,
      ingredients: r.ingredients.slice(0, 80).filter((i) => i && typeof i === 'object' && i.name).map((i) => {
        const out = { name: str(i.name, 200), measure: str(i.measure, 60) };
        if (i.match) out.match = str(i.match, 120);
        if (i.optional) out.optional = true;
        if (i.subRecipe && /^[A-Za-z0-9_.:-]{1,200}$/.test(String(i.subRecipe.id || ''))) out.subRecipe = { id: String(i.subRecipe.id), name: str(i.subRecipe.name, 150) };
        return out;
      }),
      credit: r.credit && typeof r.credit === 'object' ? { text: str(r.credit.text, 300), licence: str(r.credit.licence, 120), licenceUrl: safeHref(r.credit.licenceUrl) } : null,
      complete: true,
      favouritedAt: str(r.favouritedAt, 30),
    };
  }

  function backupText() {
    return JSON.stringify({
      app: 'Pantry Chef', kind: 'backup', version: 1, exported: new Date().toISOString(),
      myRecipes: window.MyRecipes.exportAll(), favourites: favourites(), pantry: state.pantry, basics: state.basics,
    });
  }

  function importBackup(text) {
    let data;
    try { data = JSON.parse(String(text || '').trim()); } catch (_) { data = null; }
    if (!data || data.kind !== 'backup' || data.app !== 'Pantry Chef') {
      $('backup-msg').textContent = "That isn't a Pantry Chef backup. Copy the whole backup text, from { to }.";
      return;
    }
    const parts = [];
    try {
      const r = window.MyRecipes.importAll(data.myRecipes || []);
      parts.push(`${plural(r.added, 'recipe')} added to My recipes` + (r.updated ? `, ${r.updated} updated` : ''));
    } catch (e) { parts.push(e.message); }
    const favs = favourites();
    const have = new Set(favs.map((f) => f.id));
    let newFavs = 0;
    for (const f of Array.isArray(data.favourites) ? data.favourites : []) {
      const c = cleanFavourite(f);
      if (c && !have.has(c.id)) { favs.push(c); have.add(c.id); newFavs++; }
    }
    save('favourites', favs);
    parts.push(`${plural(newFavs, 'favourite')} added`);
    // Ingredients and basics: add any you don't already have.
    const addAll = (list, more) => {
      let n = 0;
      for (const x of Array.isArray(more) ? more : []) {
        const v = str(x, 60).trim();
        if (v && !list.some((y) => Core.normalize(y) === Core.normalize(v))) { list.push(v); n++; }
      }
      return n;
    };
    const ing = addAll(state.pantry, data.pantry);
    const bas = addAll(state.basics, data.basics);
    if (ing) { pantryChanged(); parts.push(`${plural(ing, 'ingredient')} added to your list`); }
    if (bas) { basicsChanged(); parts.push(`${plural(bas, 'basic')} added`); }
    renderMyRecipes();
    renderFavourites();
    if (state.searched) state.stale = true, renderResults();
    $('backup-msg').textContent = 'Imported: ' + parts.join('; ') + '.';
    $('import-text').value = '';
  }

  $('export-btn').addEventListener('click', () => {
    $('export-text').value = backupText();
    $('export-box').hidden = false;
    $('import-box').hidden = true;
    const n = window.MyRecipes.exportAll().length;
    const f = favourites().length;
    $('backup-msg').textContent = `Backup ready: ${plural(n, 'saved recipe')} and ${plural(f, 'favourite')}.`;
  });
  $('export-copy').addEventListener('click', async () => {
    const box = $('export-text');
    let ok = false;
    try { await navigator.clipboard.writeText(box.value); ok = true; } catch (_) {
      box.focus(); box.select();
      try { ok = document.execCommand('copy'); } catch (__) { ok = false; }
    }
    $('backup-msg').textContent = ok ? 'Copied. Paste it somewhere safe, such as an email to yourself or a note.'
      : 'Copy the text in the box: press and hold it, then Select all and Copy.';
  });
  $('export-download').addEventListener('click', () => {
    const blob = new Blob([backupText()], { type: 'application/json' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `pantry-chef-backup-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  });
  $('import-show').addEventListener('click', () => {
    $('import-box').hidden = false;
    $('export-box').hidden = true;
    $('backup-msg').textContent = '';
    $('import-text').focus();
  });
  $('import-btn').addEventListener('click', () => importBackup($('import-text').value));

  // In the Android app (from version 5), files go through the phone's own file picker.
  const appFiles = () => window.PantryChefAndroid && typeof window.PantryChefAndroid.saveFile === 'function';
  $('export-savefile').hidden = !appFiles();
  $('import-openfile').hidden = !appFiles();
  $('export-savefile').addEventListener('click', () => {
    window.PantryChefAndroid.saveFile(`pantry-chef-backup-${new Date().toISOString().slice(0, 10)}.json`, backupText());
  });
  $('import-openfile').addEventListener('click', () => window.PantryChefAndroid.openFile());
  window.PantryChefImportText = (text) => importBackup(text);
  window.PantryChefFileSaved = () => { $('backup-msg').textContent = 'Backup saved. Keep it somewhere safe.'; };
  $('import-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (file.size > 20e6) { $('backup-msg').textContent = 'That file is too big to be a Pantry Chef backup.'; return; }
    importBackup(await file.text());
    e.target.value = '';
  });

  function showStorage() {
    if (!window.PantryStore) return;
    const u = window.PantryStore.usage();
    const mb = (n) => (n * 2 / 1e6).toFixed(1);   // characters take about 2 bytes
    $('storage-use').textContent = u.database
      ? `Saved recipes and favourites use ${mb(u.big)} MB, with plenty of room for more.`
      : `Saved data uses ${mb(u.big + u.small)} MB of about 5 MB this browser allows.` + (u.error ? ` (${u.error})` : '');
  }

  function renderMyRecipes() {
    showStorage();
    const list = window.MyRecipes.all();
    $('my-summary').textContent = list.length ? `${list.length} saved` : 'none saved yet';
    $('my-list').replaceChildren(...list.map((r) => el('li', null,
      el('a', { href: '#recipe/' + encodeURIComponent(r.id) }, r.name),
      el('span', { class: 'meta' }, r.sourceName.replace(/^My recipes · /, ' · ')),
      el('button', {
        type: 'button',
        'aria-label': `Remove ${r.name}`,
        onclick: () => {
          window.MyRecipes.remove(r.id);
          renderMyRecipes();
          if (state.searched) state.stale = true, renderResults();
        },
      }, '×'))));
    document.body.classList.toggle('in-android-app', !!window.PantryChefAndroid);
    const href = window.MyRecipes.bookmarkHref(location.origin + location.pathname);
    $('bookmark-link').setAttribute('href', href);
    $('copy-bookmark').onclick = async (e) => {
      try { await navigator.clipboard.writeText(href); e.target.textContent = 'Copied'; }
      catch (_) { e.target.textContent = "Couldn't copy"; }
      setTimeout(() => { e.target.textContent = 'Copy the bookmark'; }, 1800);
    };
  }

  // ---- basics -----------------------------------------------------------------------

  function renderBasics() {
    $('basics-chips').replaceChildren(...chipList(state.basics, removeBasic, ' from basics'));
    $('basics-summary').textContent = state.basics.length ? state.basics.join(', ') : 'none';
  }

  function basicsChanged() {
    save('basics', state.basics);
    renderBasics();
    if (state.searched) regroup();
  }

  function addBasics(text) {
    for (const b of splitList(text)) {
      if (!state.basics.some((x) => Core.normalize(x) === Core.normalize(b))) state.basics.push(b);
    }
    basicsChanged();
  }

  function removeBasic(i) {
    state.basics.splice(i, 1);
    basicsChanged();
  }

  // ---- pantry -----------------------------------------------------------------------

  function pantryChanged() {
    save('pantry', state.pantry);
    renderPantry();
    if (state.searched) { state.stale = true; renderResults(); }
  }

  function addIngredients(text) {
    let added = false;
    for (const p of splitList(text)) {
      const exists = state.pantry.some((x) => Core.normalize(x) === Core.normalize(p));
      if (!exists) { state.pantry.push(p); added = true; }
    }
    if (added) pantryChanged();
  }

  function removeIngredient(i) {
    if (Core.normalize(state.pantry[i]) === Core.normalize(state.main)) setMain('');
    state.pantry.splice(i, 1);
    pantryChanged();
  }

  // Tap an ingredient to make it the main one; tap it again to clear it.
  function setMain(name) {
    state.main = name;
    if (name) save('main', name); else forget('main');
  }

  function toggleMain(name) {
    setMain(Core.normalize(state.main) === Core.normalize(name) ? '' : name);
    renderPantry();
    if (state.searched) regroup(); // the search covers every ingredient, so no new search is needed
  }

  function renderPantry() {
    if (state.main && !state.pantry.some((p) => Core.normalize(p) === Core.normalize(state.main))) setMain('');
    const isMain = (name) => state.main && Core.normalize(name) === Core.normalize(state.main);
    $('chips').replaceChildren(...state.pantry.map((name, i) =>
      el('li', { class: isMain(name) ? 'main' : null },
        el('button', {
          type: 'button',
          class: 'chip-name',
          'aria-pressed': isMain(name) ? 'true' : 'false',
          title: isMain(name) ? 'Main ingredient. Tap to clear.' : 'Tap to make this the main ingredient',
          onclick: () => toggleMain(name),
        }, isMain(name) ? '★ ' : '', name),
        el('button', { type: 'button', 'aria-label': `Remove ${name}`, onclick: () => removeIngredient(i) }, '×'))));
    $('main-hint').textContent = state.main
      ? `Only recipes with ${state.main} are shown. Tap it again to show all.`
      : 'Tap an ingredient to make it the main one: only recipes using it will be shown.';
    $('main-hint').hidden = state.pantry.length === 0;
    $('find').disabled = state.pantry.length === 0 && !$('ingredient-input').value.trim();
    $('clear').hidden = state.pantry.length === 0;
  }

  // ---- search -----------------------------------------------------------------------

  function setStatus(text, fraction) {
    $('status').hidden = !text;
    $('status-text').textContent = text || '';
    $('status-bar').style.width = Math.round((fraction || 0) * 100) + '%';
  }

  function sources() {
    // Order matters for duplicates: the first source's version of a recipe is kept.
    const list = [
      { name: 'My recipes', find: (p) => window.MyRecipes.findRecipes(p) },
      { name: 'TheMealDB', find: (p) => window.MealDB.findRecipes(p, { onProgress: setStatus }) },
      { name: 'Wikibooks Cookbook', find: (p) => window.Wikibooks.findRecipes(p) },
      { name: 'ForkRecipe', find: (p) => window.ForkRecipe.findRecipes(p) },
      { name: 'US Government recipes', find: (p) => window.GovRecipes.findRecipes(p) },
      { name: 'Classic cookbooks', find: (p) => window.Books.findRecipes(p, { pantry: state.pantry, basics: state.basics }) },
      { name: 'Recipe websites', find: (p) => window.WebRecipes.findRecipes(p, { pantry: state.pantry, basics: state.basics, main: state.main }) },
    ];
    if (state.spoonKey) list.push({ name: 'Spoonacular', find: (p) => window.Spoonacular.findRecipes(p, state.spoonKey) });
    return list;
  }

  async function search() {
    if (!state.pantry.length) return;
    $('find').disabled = true;
    $('results').replaceChildren();
    setStatus('Searching recipes…', 0.02);

    // Search with your main ingredients: salt, butter and basics would otherwise pull in
    // every recipe that happens to use them.
    // Always search with all your main ingredients, so recipes that use more of yours are found.
    // The main ingredient, if chosen, only filters what's shown (in regroup), so it never finds
    // fewer recipes than a search without it.
    const mains = Core.mainIngredients(state.pantry, state.basics);
    if (state.main && !mains.some((m) => Core.normalize(m) === Core.normalize(state.main))) mains.unshift(state.main);
    const list = sources();
    const results = await Promise.allSettled(list.map((s) => s.find(mains)));

    state.notices = [];
    state.found = list.map((s, i) => {
      const r = results[i];
      if (r.status === 'fulfilled') return { name: s.name, recipes: r.value };
      const e = r.reason || {};
      let error = e.message || "couldn't be reached";
      if (s.name === 'Spoonacular' && e.status === 401) error += ' Check the key under Recipe sources.';
      return { name: s.name, error };
    });
    if (!state.spoonKey) state.notices.push('Add a Spoonacular key under Recipe sources to search more recipes from food websites and blogs.');
    const left = state.spoonKey && window.Spoonacular.quotaLeft();
    if (left != null && left !== '' && left !== false) state.notices.push(`Spoonacular points left today: ${Math.max(0, Math.floor(left))}.`);

    setStatus('');
    $('find').disabled = state.pantry.length === 0;

    if (state.found.every((f) => f.error)) {
      $('results').replaceChildren(el('div', { class: 'card error' },
        el('strong', null, "Couldn't reach any recipe source. "),
        'Check your internet connection and try again.',
        state.found.map((f) => el('div', { class: 'meta' }, `${f.name}: ${f.error}`))));
      return;
    }

    state.recipes = Core.dedupe(state.found.flatMap((f) => f.recipes || []));
    state.searched = true;
    state.stale = false;
    regroup();
    $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function regroup() {
    state.groups = Core.groupRecipes(state.recipes, state.pantry, state.basics, 3, { main: state.main });
    renderResults();
  }

  const GROUP_SUBTITLES = [
    'Everything you need is in your list or your basics.',
    'One more ingredient to buy.',
    'Two more ingredients to buy.',
    'Three more ingredients to buy.',
  ];

  function recipeCard(entry) {
    const { recipe, need, usedYours } = entry;
    return el('button', {
      type: 'button',
      class: 'card recipe-card',
      onclick: () => { location.hash = 'recipe/' + encodeURIComponent(recipe.id); },
    },
    picture(recipe.thumb || recipe.image, '', 'thumb'),
    el('div', { class: 'body' },
      el('h3', null, isFavourite(recipe.id) ? el('span', { class: 'fav-mark', 'aria-label': 'Favourite' }, '★ ') : null, recipe.name),
      el('div', { class: 'meta' }, `Uses ${usedYours} of your ${state.pantry.length} · ${plural(recipe.ingredients.length, 'ingredient')}`),
      need.length ? el('div', { class: 'buy' }, el('strong', null, 'Buy: '), listText(need)) : null,
      el('div', { class: 'source-tag' }, `${courseLabel(courseOf(recipe))} · ${recipe.sourceName}`)));
  }

  function renderGroup(group) {
    const visible = group.recipes.slice(0, SHOW_PER_GROUP);
    const grid = el('div', { class: 'grid' }, visible.map(recipeCard));
    const rest = group.recipes.length - visible.length;
    const more = rest > 0 ? el('button', {
      type: 'button',
      class: 'btn secondary more',
      onclick: (e) => {
        group.recipes.slice(SHOW_PER_GROUP).forEach((r) => grid.append(recipeCard(r)));
        e.target.remove();
      },
    }, `Show ${rest} more`) : null;

    return el('section', { class: 'group', 'data-missing': group.missing },
      el('div', { class: 'group-head' },
        el('span', { class: 'badge', 'aria-hidden': 'true' }, group.missing === 0 ? '✓' : '+' + group.missing),
        el('h2', null, group.title),
        el('span', { class: 'group-sub' }, `${GROUP_SUBTITLES[group.missing]} ${plural(group.recipes.length, 'recipe')}.`)),
      group.recipes.length ? grid : el('p', { class: 'empty' }, 'No recipes in this group.'),
      more);
  }

  // "Searched: TheMealDB 4 · Wikibooks Cookbook 7 · ForkRecipe 12 · Spoonacular failed"
  // ---- courses ----------------------------------------------------------------------

  const courseCache = new WeakMap();
  function courseOf(recipe) {
    if (!courseCache.has(recipe)) courseCache.set(recipe, Core.courseOf(recipe));
    return courseCache.get(recipe);
  }
  const COURSE_LABEL = { main: 'Main', soup: 'Soup', side: 'Side', starter: 'Starter', sauce: 'Sauce or extra', dessert: 'Dessert or baking', other: 'Other' };
  const courseLabel = (id) => COURSE_LABEL[id] || '';

  // ---- sorting and filtering within each group -----------------------------------------

  // Where a recipe is from, in a few kinds: "Classic cookbooks", "Recipe websites", "Spoonacular"…
  function sourceKind(recipe) {
    if (recipe.sourceGroup) return recipe.sourceGroup;
    if (/spoonacular/i.test(recipe.sourceName || '')) return 'Spoonacular';
    return recipe.sourceName || 'Other';
  }

  // Whether the method can be read in the app (most website recipes link to the site for it).
  const hasMethod = (recipe) => !recipe.methodOn || (recipe.steps && recipe.steps.length > 0);

  // "Takes 1 hr 20 min" → 80; unknown → Infinity.
  function minutes(recipe) {
    const text = `${recipe.category || ''} ${(recipe.tags || []).join(' ')}`;
    const m = text.match(/(?:(\d+)\s*hr?s?)?\s*(?:(\d+)\s*min)/i) || text.match(/(\d+)\s*hr?s?\b/i);
    if (!m) return Infinity;
    const n = m.length === 3 ? (Number(m[1] || 0) * 60 + Number(m[2] || 0)) : Number(m[1]) * 60;
    return n > 0 ? n : Infinity;
  }

  const SORTS = [
    { id: 'best', label: 'Best match' },
    { id: 'yours', label: 'Uses most of yours' },
    { id: 'fewest', label: 'Fewest ingredients' },
    { id: 'quickest', label: 'Quickest first' },
    { id: 'favourites', label: 'Favourites first' },
    { id: 'name', label: 'Name, A to Z' },
  ];
  const SORT_KEYS = {
    best: null,   // the order the search worked out: closest first
    yours: (a, b) => b.usedYours - a.usedYours,
    fewest: (a, b) => a.recipe.ingredients.length - b.recipe.ingredients.length,
    quickest: (a, b) => minutes(a.recipe) - minutes(b.recipe),
    favourites: (a, b) => isFavourite(b.recipe.id) - isFavourite(a.recipe.id),
    name: (a, b) => a.recipe.name.localeCompare(b.recipe.name),
  };

  // "nuts, mushroom" → ['nuts', 'mushroom']
  const wordsOf = (text) => String(text || '').split(/[,;]+/).map((w) => w.trim()).filter(Boolean);
  // Words that stand for a group of ingredients, for "Leave out: nuts" and the like.
  const FOOD_GROUPS = {
    nut: ['nut', 'almond', 'walnut', 'pecan', 'cashew', 'peanut', 'hazelnut', 'pistachio', 'macadamia', 'pine nut', 'brazil nut', 'chestnut', 'praline', 'marzipan', 'nutella'],
    dairy: ['milk', 'cheese', 'cream', 'butter', 'yoghurt', 'yogurt', 'buttermilk', 'ghee', 'parmesan', 'mozzarella', 'cheddar', 'feta', 'ricotta', 'custard'],
    shellfish: ['prawn', 'shrimp', 'crab', 'lobster', 'crayfish', 'scallop', 'mussel', 'clam', 'oyster', 'squid', 'calamari', 'octopus'],
    seafood: ['fish', 'salmon', 'tuna', 'cod', 'snapper', 'barramundi', 'trout', 'anchovy', 'sardine', 'prawn', 'shrimp', 'crab', 'lobster', 'scallop', 'mussel', 'clam', 'oyster', 'squid', 'calamari', 'octopus'],
    meat: ['beef', 'pork', 'lamb', 'chicken', 'turkey', 'duck', 'veal', 'bacon', 'ham', 'sausage', 'mince', 'steak', 'venison', 'kangaroo', 'goat', 'mutton', 'chorizo', 'salami', 'prosciutto'],
    gluten: ['flour', 'bread', 'pasta', 'noodle', 'breadcrumb', 'couscous', 'barley', 'rye', 'semolina', 'spaghetti', 'pastry', 'wheat'],
  };
  const expand = (word) => {
    const w = Core.normalize(word);
    return FOOD_GROUPS[w] || FOOD_GROUPS[w.replace(/s$/, '')] || [word];
  };
  const mentions = (recipe, word) => expand(word).some((w) => recipe.name.toLowerCase().includes(w.toLowerCase())
    || recipe.ingredients.some((i) => Core.ingredientMatches(w, Core.nameOf(i))));

  function passesFilters(entry) {
    const v = state.view;
    const r = entry.recipe;
    if (!state.courses.includes(courseOf(r))) return false;
    if (v.sources.length && !v.sources.includes(sourceKind(r))) return false;
    if (v.favouritesOnly && !isFavourite(r.id)) return false;
    if (v.methodOnly && !hasMethod(r)) return false;
    if (wordsOf(v.include).some((w) => !mentions(r, w))) return false;
    if (wordsOf(v.exclude).some((w) => mentions(r, w))) return false;
    return true;
  }

  // The groups, with only the courses and recipes you've chosen, sorted your way.
  function visibleGroups() {
    const key = SORT_KEYS[state.view.sort];
    return state.groups.map((g) => {
      const recipes = g.recipes.filter(passesFilters);
      if (key) recipes.sort((a, b) => key(a, b) || g.recipes.indexOf(a) - g.recipes.indexOf(b));
      return Object.assign({}, g, { recipes });
    });
  }

  function setView(change) {
    Object.assign(state.view, change);
    save('view', state.view);
    renderResults();
  }

  const filtersOn = () => {
    const v = state.view;
    return v.sources.length + (v.favouritesOnly ? 1 : 0) + (v.methodOnly ? 1 : 0) + (v.include ? 1 : 0) + (v.exclude ? 1 : 0);
  };

  let filtersOpen = false;

  // "Sort: [Best match ▾]  Filters (2) ▸": sources, favourites, method in the app, with / without.
  function sortAndFilter() {
    const v = state.view;
    const kinds = new Map();
    for (const g of state.groups) for (const e of g.recipes) {
      if (state.courses.includes(courseOf(e.recipe))) kinds.set(sourceKind(e.recipe), (kinds.get(sourceKind(e.recipe)) || 0) + 1);
    }
    const chip = (label, on, onclick, count) => el('button', {
      type: 'button', class: 'course' + (on ? ' on' : ''), 'aria-pressed': on ? 'true' : 'false', onclick,
    }, label, count == null ? null : el('span', { class: 'count' }, String(count)));
    const textBox = (id, label, value, placeholder) => el('label', { class: 'filter-text', for: id },
      el('span', null, label),
      el('input', {
        id, type: 'text', value, placeholder, autocomplete: 'off',
        onchange: (e) => setView({ [id === 'filter-include' ? 'include' : 'exclude']: e.target.value.trim() }),
        onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } },
      }));
    const n = filtersOn();
    const details = el('details', { class: 'filters', open: filtersOpen || undefined, ontoggle: (e) => { filtersOpen = e.target.open; } },
      el('summary', null, n ? `Filters (${n} on)` : 'Filters'),
      el('div', { class: 'filter-label' }, 'From'),
      el('div', { class: 'course-buttons' }, [...kinds.entries()].sort((a, b) => b[1] - a[1]).map(([kind, count]) =>
        chip(kind, v.sources.includes(kind),
          () => setView({ sources: v.sources.includes(kind) ? v.sources.filter((k) => k !== kind) : [...v.sources, kind] }), count))),
      el('div', { class: 'course-buttons' },
        chip('★ Favourites only', v.favouritesOnly, () => setView({ favouritesOnly: !v.favouritesOnly })),
        chip('Method in the app', v.methodOnly, () => setView({ methodOnly: !v.methodOnly }))),
      textBox('filter-include', 'Must have', v.include, 'e.g. cheese, bacon'),
      textBox('filter-exclude', 'Leave out', v.exclude, 'e.g. nuts, mushroom'),
      n ? el('button', { type: 'button', class: 'btn link inline', onclick: () => setView({ sources: [], favouritesOnly: false, methodOnly: false, include: '', exclude: '' }) }, 'Clear filters') : null);
    return el('div', { class: 'card notice sortfilter' },
      el('label', { class: 'sort', for: 'sort-by' }, el('strong', null, 'Sort each group by '),
        el('select', { id: 'sort-by', onchange: (e) => setView({ sort: e.target.value }) },
          SORTS.map((s) => el('option', { value: s.id, selected: s.id === v.sort || undefined }, s.label)))),
      details);
  }

  function toggleCourse(id) {
    state.courses = state.courses.includes(id) ? state.courses.filter((c) => c !== id) : [...state.courses, id];
    save('courses', state.courses);
    renderResults();
  }

  // "Show: [Mains 24] [Soups 3] [Sides 40] …": mains and soups are on at first.
  function courseButtons() {
    const counts = new Map();
    for (const g of state.groups) for (const e of g.recipes) counts.set(courseOf(e.recipe), (counts.get(courseOf(e.recipe)) || 0) + 1);
    return el('div', { class: 'card notice courses' },
      el('div', null, el('strong', null, 'Show'), ' (tap to choose):'),
      el('div', { class: 'course-buttons' }, Core.COURSES.map((c) => {
        const on = state.courses.includes(c.id);
        return el('button', {
          type: 'button',
          class: 'course' + (on ? ' on' : ''),
          'aria-pressed': on ? 'true' : 'false',
          onclick: () => toggleCourse(c.id),
        }, c.label, el('span', { class: 'count' }, String(counts.get(c.id) || 0)));
      })));
  }

  // Recipe sites the app doesn't read (taste.com.au's robots.txt forbids automated collection, and
  // the others' terms are similar). Instead, links open a Google search of each site in a new tab.
  // Google expects every word to appear, so they use your main ingredient and up to three others,
  // not basics.
  const OTHER_SITES = [
    { site: 'taste.com.au', name: 'taste.com.au' },
    { site: 'bestrecipes.com.au', name: 'Best Recipes' },
    { site: 'allrecipes.com', name: 'Allrecipes' },
    { site: 'delicious.com.au', name: 'delicious.' },
    { site: 'recipetineats.com', name: 'RecipeTin Eats' },
    { site: 'tasteofhome.com', name: 'Taste of Home' },
    { site: 'bbcgoodfood.com', name: 'BBC Good Food' },
    { site: 'jamieoliver.com', name: 'Jamie Oliver' },
    { site: 'woolworths.com.au', name: 'Woolworths' },
    { site: 'coles.com.au', name: 'Coles' },
    { site: 'aldi.com.au', name: 'Aldi' },
    { site: 'iga.com.au', name: 'IGA' },
  ];

  // The ingredients the site searches can use: the main one first, then the rest of your list.
  function tasteSearchChoices() {
    const listed = state.pantry.filter((p) => !Core.coveredByBasics(state.basics, p));
    return state.main ? [state.main, ...listed.filter((p) => Core.normalize(p) !== Core.normalize(state.main))] : listed;
  }

  // The searches go through DuckDuckGo, which keeps to the one site. Google, in the Android
  // app's browser, often ignored "site:" and showed any website. They use 3 words by default
  // (the main one and the next two); tap a word to add or leave it out.
  let siteWords = null;   // the words picked, or null for the default
  function tasteSearchWords() {
    const choices = tasteSearchChoices();
    const picked = siteWords && siteWords.filter((w) => choices.includes(w));
    return picked && picked.length ? picked : choices.slice(0, 3);
  }

  function toggleSiteWord(word) {
    const words = tasteSearchWords();
    const next = words.includes(word) ? words.filter((w) => w !== word) : [...words, word];
    if (next.length) siteWords = tasteSearchChoices().filter((w) => next.includes(w));
    renderResults();
  }

  function tasteSearch() {
    const choices = tasteSearchChoices();
    const words = tasteSearchWords();
    if (!words.length) return null;
    const href = (site) => 'https://duckduckgo.com/?q=' + encodeURIComponent(`site:${site} ${words.join(' ')} recipe`);
    return el('div', { class: 'card notice taste' },
      el('div', null, 'More ideas from recipe sites, searching for:'),
      el('div', { class: 'site-words' }, choices.map((w) => el('button', {
        type: 'button', class: 'site-word' + (words.includes(w) ? ' on' : ''),
        'aria-pressed': String(words.includes(w)), onclick: () => toggleSiteWord(w),
      }, w))),
      el('ul', { class: 'site-links' }, OTHER_SITES.map((s) => el('li', null,
        el('a', { href: href(s.site), target: '_blank', rel: 'noopener', class: 'taste-link' }, `Search ${s.name} ↗`)))),
      el('div', { class: 'meta' }, 'Tap a word to add or remove it. Each link searches only that site. If one finds nothing, try fewer words.'));
  }

  function searchedLine(groups) {
    const shown = new Map();
    for (const g of groups) {
      for (const r of g.recipes) {
        const key = r.recipe.sourceGroup || r.recipe.sourceName;
        shown.set(key, (shown.get(key) || 0) + 1);
      }
    }
    const parts = state.found.map((f) => {
      if (f.error) return el('li', { class: 'failed' }, `${f.name}: ${f.error}`);
      return el('li', null, `${f.name}: ${plural(shown.get(f.name) || 0, 'recipe')}`);
    });
    return el('div', { class: 'card notice searched' },
      el('div', null, el('strong', null, 'Searched'), ' (recipes within 3 extra ingredients):'),
      el('ul', null, parts),
      state.notices.map((n) => el('div', null, n)));
  }

  function renderResults() {
    if (!state.searched) return;
    const top = [];
    if (state.stale) {
      top.push(el('div', { class: 'card notice stale' },
        'Your ingredients have changed. ',
        el('button', { type: 'button', class: 'btn link inline', onclick: search }, 'Find recipes again'),
        ' to update the list.'));
    }
    const groups = visibleGroups();
    top.push(searchedLine(groups));
    top.push(courseButtons());
    top.push(sortAndFilter());
    top.push(tasteSearch());
    if (state.main) {
      top.push(el('div', { class: 'card notice stale' },
        el('div', null,
          el('strong', null, `★ ${state.main}`), ': only recipes using it are shown. ',
          el('button', { type: 'button', class: 'btn link inline', onclick: () => toggleMain(state.main) }, 'Show all'))));
    }

    const total = groups.reduce((n, g) => n + g.recipes.length, 0);
    const hidden = state.groups.reduce((n, g) => n + g.recipes.length, 0) - total;
    if (!total) {
      $('results').replaceChildren(...top, el('div', { class: 'card error' },
        hidden
          ? [el('strong', null, `No recipes match what you've chosen. `), `${plural(hidden, 'other recipe')} matched: change the kinds or filters above to see them.`]
          : [el('strong', null, 'No recipes found within 3 extra ingredients. '),
            'Try adding more ingredients or basics, or more general names, such as "chicken" rather than "chicken thighs".',
            state.main ? ` Or clear ${state.main} as the main ingredient.` : '']));
      return;
    }
    $('results').replaceChildren(...top, ...groups.map(renderGroup));
  }

  // ---- recipe screen ----------------------------------------------------------------

  function ingredientList(items, cls) {
    return el('ul', { class: 'ing ' + cls }, items.map((i) =>
      el('li', null, el('span', { class: 'name' }, i.name), el('span', { class: 'qty' }, i.measure))));
  }

  const backButton = () =>
    el('button', { type: 'button', class: 'btn secondary back', onclick: () => { location.hash = ''; } }, '← Back to recipes');

  let openToken = 0;

  const linked = new Map(); // recipes opened by following a link, not part of the results

  async function openRecipe(id) {
    const token = ++openToken;
    let recipe = state.recipes.find((r) => r.id === id) || linked.get(id)
      || (/^my-/.test(id) ? window.MyRecipes.all().find((r) => r.id === id) : null)
      || favourites().find((r) => r.id === id);
    if (!recipe && /^gov-/.test(id)) {
      try { recipe = await window.GovRecipes.recipeById(id); } catch (_) { recipe = null; }
      if (token !== openToken) return;
    }
    if (!recipe && /^book-/.test(id)) {
      $('recipe-view').replaceChildren(backButton(), el('div', { class: 'card panel loading' }, 'Loading…'));
      try { recipe = await window.Books.recipeById(id); } catch (_) { recipe = null; }
      if (token !== openToken) return;
      if (recipe) linked.set(id, recipe);
    }
    if (!recipe) { location.hash = ''; return; }
    if (recipe.complete) { renderRecipe(recipe); return; }

    $('recipe-view').replaceChildren(backButton(),
      el('div', { class: 'card panel loading' }, `Loading ${recipe.name}…`));
    try {
      const full = recipe.completeWith === 'books' ? await window.Books.completeRecipe(recipe)
        : recipe.completeWith === 'web' ? await window.WebRecipes.completeRecipe(recipe)
          : await window.Spoonacular.completeRecipe(recipe, state.spoonKey);
      const i = state.recipes.findIndex((r) => r.id === id);
      if (i >= 0) {
        state.recipes[i] = full;
        regroup(); // the full ingredient list can change which group it belongs in
      } else {
        linked.set(id, full);
      }
      if (token === openToken) renderRecipe(full);
    } catch (e) {
      if (token !== openToken) return;
      renderRecipe(recipe, (e && e.message) || "Couldn't load this recipe's method.");
    }
  }

  function renderRecipe(recipe, loadError) {
    const view = $('recipe-view');
    const items = Core.classifyIngredients(recipe, state.pantry, state.basics);
    const by = (s) => items.filter((i) => i.status === s);
    const have = by('have');
    const need = by('need');
    const basics = by('staple');
    const optional = by('optional');
    const fromRecipes = by('recipe');
    const openLink = (link) => el('a', { href: '#recipe/' + encodeURIComponent(link.id), class: 'recipe-link' }, link.name);
    // "Boil the carrots in white broth ⟦12⟧" → "… white broth (see Bouillon Blanc)"
    const stepText = (text) => text.split(/\u27e6(\d+)\u27e7/).map((part, i) => {
      if (i % 2 === 0) return part;
      const link = recipe.links && recipe.links[part];
      return link ? el('span', null, '(see ', openLink(link), ')') : '';
    });
    const steps = recipe.steps || [];
    const done = new Set(load('done:' + recipe.id, []));

    const copyBtn = need.length ? el('button', {
      type: 'button',
      class: 'btn secondary copy',
      onclick: async (e) => {
        const text = need.map((i) => `- ${i.name}${i.measure ? ' (' + i.measure + ')' : ''}`).join('\n');
        try { await navigator.clipboard.writeText(`Shopping list for ${recipe.name}:\n${text}`); e.target.textContent = 'Copied'; }
        catch (_) { e.target.textContent = "Couldn't copy"; }
        setTimeout(() => { e.target.textContent = 'Copy shopping list'; }, 1800);
      },
    }, 'Copy shopping list') : null;

    let method;
    if (loadError) {
      method = el('div', null,
        el('p', { class: 'empty' }, loadError),
        el('button', { type: 'button', class: 'btn secondary', onclick: () => openRecipe(recipe.id) }, 'Try again'));
    } else if (steps.length) {
      method = el('ol', { class: 'steps' }, steps.map((text, i) =>
        el('li', null, el('label', null,
          el('input', {
            type: 'checkbox',
            checked: done.has(i),
            onchange: (e) => {
              e.target.checked ? done.add(i) : done.delete(i);
              save('done:' + recipe.id, [...done]);
            },
          }),
          el('span', null, stepText(text))))));
    } else if (recipe.methodOn) {
      method = el('div', null,
        el('p', null, `The method is on ${recipe.methodOn}. `,
          el('a', { href: recipe.source, target: '_blank', rel: 'noopener' }, `Open the recipe ↗`)),
        el('p', { class: 'hint' }, document.body.classList.contains('in-android-app')
          ? 'Tap Save to Pantry Chef on that page to keep the full recipe, with amounts and method, in My recipes.'
          : 'Use the Save to Pantry Chef bookmark on that page to keep the full recipe, with amounts and method, in My recipes.'),
        // The recipes were collected in October 2024; a site may have moved or closed since.
        el('p', { class: 'hint' }, 'Page moved or gone? ',
          el('a', { href: 'https://web.archive.org/web/2024/' + recipe.source, target: '_blank', rel: 'noopener' },
            'Open the Internet Archive’s copy ↗')));
    } else {
      method = el('p', { class: 'empty' }, 'This recipe has no written method. Try the original recipe link.');
    }

    const credit = recipe.credit ? el('p', { class: 'credit' },
      recipe.credit.text + ' ',
      recipe.source ? el('a', { href: recipe.source, target: '_blank', rel: 'noopener' }, 'Original') : null,
      recipe.credit.licenceUrl
        ? [' · Licensed ', el('a', { href: recipe.credit.licenceUrl, target: '_blank', rel: 'noopener' }, recipe.credit.licence)]
        : ` · ${recipe.credit.licence}`,
      recipe.sourceName === 'ForkRecipe' ? '. Not affiliated with ForkRecipe.' : '.') : null;

    view.replaceChildren(
      backButton(),

      el('div', { class: 'card hero' + (recipe.image ? '' : ' no-image') }, el('div', { class: 'hero-inner' },
        recipe.image ? picture(recipe.image, recipe.name) : null,
        el('div', { class: 'hero-text' },
          el('h2', null, recipe.name),
          el('div', { class: 'meta' }, [courseLabel(courseOf(recipe)), recipe.area, recipe.category, ...recipe.tags].filter(Boolean).join(' · ')),
          el('ul', { class: 'stats' },
            el('li', null, el('strong', null, items.length), 'ingredients'),
            el('li', null, el('strong', null, have.length), 'you have'),
            el('li', null, el('strong', null, need.length), 'to buy'),
            el('li', null, el('strong', null, steps.length), steps.length === 1 ? 'step' : 'steps')),
          el('div', { class: 'meta from' }, 'From ' + recipe.sourceName),
          el('button', {
            type: 'button',
            class: 'btn secondary fav' + (isFavourite(recipe.id) ? ' on' : ''),
            'aria-pressed': String(isFavourite(recipe.id)),
            onclick: (e) => {
              const on = toggleFavourite(recipe);
              e.currentTarget.classList.toggle('on', on);
              e.currentTarget.setAttribute('aria-pressed', String(on));
              e.currentTarget.textContent = on ? '★ Favourite' : '☆ Favourite';
              if (state.searched) renderResults();
            },
          }, isFavourite(recipe.id) ? '★ Favourite' : '☆ Favourite'),
          el('div', { class: 'links' },
            recipe.source ? el('a', { href: recipe.source, target: '_blank', rel: 'noopener' }, recipe.sourceLabel || 'Original recipe ↗') : null,
            recipe.youtube ? el('a', { href: recipe.youtube, target: '_blank', rel: 'noopener' }, 'Video ↗') : null,
            // In case the original site is down or gone (Project Gutenberg has maintenance days).
            /^https?:\/\//.test(recipe.source || '') && !/web\.archive\.org/.test(recipe.source)
              ? el('a', { href: 'https://web.archive.org/web/2024/' + recipe.source, target: '_blank', rel: 'noopener', class: 'archive-link' }, 'Internet Archive copy ↗')
              : null)))),

      el('div', { class: 'detail-grid' },
        el('section', { class: 'card panel' },
          el('h3', null, 'Ingredients'),
          recipe.note ? el('p', { class: 'steps-note' }, recipe.note) : null,
          need.length ? [el('h4', null, `To buy (${need.length})`), ingredientList(need, 'need'), copyBtn] : null,
          have.length ? [el('h4', null, `You have (${have.length})`), ingredientList(have, 'have')] : null,
          basics.length ? [el('h4', null, `Your basics (${basics.length})`), ingredientList(basics, 'staple')] : null,
          optional.length ? [el('h4', null, `Optional (${optional.length})`), ingredientList(optional, 'optional')] : null,
          fromRecipes.length ? [
            el('h4', null, `Made from other recipes (${fromRecipes.length})`),
            el('ul', { class: 'ing recipe' }, fromRecipes.map((i) => el('li', null,
              el('span', { class: 'name' }, i.name, ': ', openLink(i.subRecipe)),
              el('span', { class: 'qty' }, i.measure)))),
            el('p', { class: 'steps-note' }, "These are made with their own recipe from the same book. Their ingredients aren't counted above."),
          ] : null),

        el('section', { class: 'card panel' },
          el('h3', null, 'Method'),
          steps.length && !loadError ? el('p', { class: 'steps-note' }, 'Tick each step off as you go.') : null,
          method)),
      credit || '');
  }

  // ---- routing ----------------------------------------------------------------------

  function route() {
    const m = location.hash.match(/^#recipe\/(.+)$/);
    const showRecipe = !!m && (state.recipes.length > 0 || /^#recipe\/(?:book|my|gov)-/.test(location.hash)
      || isFavourite(decodeURIComponent(m[1])));
    $('search-view').hidden = showRecipe;
    $('recipe-view').hidden = !showRecipe;
    if (showRecipe) {
      openRecipe(decodeURIComponent(m[1]));
      window.scrollTo(0, 0);
    } else {
      openToken++;
      if (m) history.replaceState(null, '', location.pathname); // stale link after a reload
    }
  }

  // ---- wire up ----------------------------------------------------------------------

  $('add-form').addEventListener('submit', (e) => {
    e.preventDefault();
    addIngredients($('ingredient-input').value);
    $('ingredient-input').value = '';
    $('ingredient-input').focus();
    renderPantry();
  });
  $('ingredient-input').addEventListener('input', (e) => {
    if (e.target.value.includes(',')) {
      const parts = e.target.value.split(',');
      e.target.value = parts.pop();
      addIngredients(parts.join(','));
    }
    renderPantry();
  });
  $('find').addEventListener('click', () => {
    const pending = $('ingredient-input').value.trim();
    if (pending) { $('ingredient-input').value = ''; addIngredients(pending); }
    search();
  });
  $('clear').addEventListener('click', () => {
    setMain('');
    state.pantry = [];
    save('pantry', state.pantry);
    state.searched = false;
    state.stale = false;
    renderPantry();
    $('results').replaceChildren();
  });
  const addBasicFromInput = () => {
    addBasics($('basic-input').value);
    $('basic-input').value = '';
  };
  $('add-basic').addEventListener('click', addBasicFromInput);
  $('basic-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addBasicFromInput(); } });
  $('reset-basics').addEventListener('click', () => { state.basics = Core.DEFAULT_BASICS.slice(); basicsChanged(); });
  $('save-key').addEventListener('click', saveKey);
  $('spoon-key').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveKey(); } });
  $('remove-key').addEventListener('click', removeKey);
  window.addEventListener('hashchange', route);

  renderSources();
  renderBasics();
  renderPantry();
  // My recipes and Favourites are read from IndexedDB first.
  const start = () => {
    receiveSavedRecipe();
    renderMyRecipes();
    renderFavourites();
    route();
  };
  (window.PantryStore ? window.PantryStore.ready : Promise.resolve()).then(start, start);
})();
