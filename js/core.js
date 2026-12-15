/*
 * Pure logic for the recipe finder: matching ingredients, grouping recipes by how many
 * ingredients are missing, and turning a recipe's instructions into numbered steps.
 * No network or DOM here, so it runs in the browser and in Node tests alike.
 */
(function (root) {
  'use strict';

  // Basics most kitchens have. The user can edit this list in the app.
  const DEFAULT_BASICS = ['salt', 'pepper', 'oil', 'water'];

  // Words that describe how an ingredient is prepared, not what it is.
  const NOISE = new Set([
    'fresh', 'freshly', 'chopped', 'diced', 'sliced', 'minced', 'grated', 'ground', 'large',
    'small', 'medium', 'whole', 'dried', 'raw', 'cooked', 'boneless', 'skinless', 'organic',
    'finely', 'roughly', 'thinly', 'peeled', 'crushed', 'beaten', 'softened', 'melted', 'cut',
    'into', 'piece', 'about', 'plus', 'for', 'serving', 'garnish', 'needed', 'optional',
    'room', 'temperature', 'packed', 'heaped', 'level', 'good', 'quality', 'cubed', 'frying',
    'deep', 'shallow', 'greasing', 'drizzling', 'nonfat', 'lowfat', 'sodium',
    'unpeeled', 'smashed', 'bruised', 'halved', 'quartered', 'trimmed', 'drained', 'rinsed',
    'coarsely', 'lightly', 'deseeded', 'seeded', 'sifted', 'shredded', 'torn', 'scrubbed',
    'of', 'and', 'or', 'to', 'taste', 'a', 'an', 'the', 'some',
  ]);

  // Words that don't change what a basic is: "fine sea salt" is still salt, "olive oil" is
  // still oil. Anything else does: "red pepper" isn't pepper, "brown sugar" isn't sugar.
  const BASIC_MODIFIERS = new Set([
    'black', 'white', 'sea', 'kosher', 'table', 'fine', 'coarse', 'flaky', 'rock', 'cracked',
    'plain', 'all', 'purpose', 'self', 'raising', 'rising', 'unsalted', 'salted', 'extra',
    'virgin', 'olive', 'vegetable', 'sunflower', 'canola', 'rapeseed', 'neutral', 'cooking',
    'light', 'mild', 'caster', 'granulated', 'cold', 'boiling', 'warm', 'lukewarm', 'iced',
    'tap', 'filtered', 'spray', 'free', 'range', 'clove', 'peppercorn', 'leaf', 'spring', 'mineral',
    // cream, milk and sugar
    'heavy', 'double', 'single', 'thickened', 'pouring', 'whipping', 'full', 'fat', 'skim',
    'skimmed', 'low', 'reduced',
  ]);

  // Typed on their own, these are vague ("pepper" might be black pepper or a red pepper), so
  // they only cover the everyday kinds, using the same rule as basics.
  const STRICT = new Set(['salt', 'pepper', 'oil', 'water', 'sugar', 'flour', 'cream', 'milk', 'vinegar']);

  // Different names for the same thing, including Australian ones. Applied before matching.
  const SYNONYMS = [
    // Australian, British and American names for the same thing. Plurals are included because
    // these run before plurals are removed.
    // Pumpkins: Australian kinds, and the American "winter squashes" that are pumpkins here.
    [/\bbutternut squash(?:es)?\b/g, 'butternut pumpkin'],
    [/\b(kent|jap|japanese|kabocha|queensland blue|jarrahdale|golden nugget|crown prince|ironbark|hubbard|acorn|buttercup|delicata|sugar|pie|blue|grey|gray)\s+(?:pumpkins?|squash(?:es)?)\b/g, '$1 pumpkin'],
    [/\bwinter squash(?:es)?\b/g, 'pumpkin'],
    // Squash, the Australian way: pattypan and other summer squashes (not zucchini).
    [/\b(?:patty ?pans?(?: squash(?:es)?)?|scallop(?:ed|ini)? squash(?:es)?|button squash(?:es)?|yellow squash(?:es)?|summer squash(?:es)?|crookneck(?: squash(?:es)?)?)\b/g, 'squash'],
    [/\bsweet potato(?:e?s)?\b/g, 'kumara'],
    // Capsicums of any colour, also called bell peppers. Kept as "capsicum" so it never
    // matches plain "pepper", the spice.
    [/\b(?:(?:red|green|yellow|orange|purple)\s+)?(?:capsicums?|bell peppers?)\b/g, 'capsicum'],
    [/\b(?:aubergines?|brinjals?)\b/g, 'eggplant'],
    // Old names in the classic cookbooks.
    [/\b(?:chinese sauce|india soy)\b/g, 'soy sauce'],
    [/\b(?:sal(?:a?e)?ratus|pearl[- ]?ash|(?:bi)?carbonate of soda|baking soda|bicarb(?:onate)?(?: soda)?)\b/g, 'bicarb soda'],
    [/\bsweet[- ]oil\b/g, 'olive oil'],
    [/\bcurrans\b/g, 'currants'],
    [/\bcinamon\b/g, 'cinnamon'],
    [/\byest\b/g, 'yeast'],
    [/\bworcester sauce\b/g, 'worcestershire sauce'],
    // Salt pork and pork fat are used for their fat (larding, frying, flavouring a stew), so
    // they aren't "pork": a boiled turkey larded with salt pork isn't a pork dish.
    [/\b(?:fat[\s-]+)?salt(?:ed)?[\s-]+(?:fat[\s-]+)?(?:(?:breast|belly|streaky)[\s-]+(?:of[\s-]+)?)?pork\b|\bpickled[\s-]+pork[\s-]+fat\b/g, 'saltpork'],
    [/\b(?:fat|larding|fresh[\s-]+fat)[\s-]+pork\b|\bpork[\s-]+(?:fat|rinds?|lard|drippings?|crackling|scratchings?)\b/g, 'porkfat'],
    [/\bcourgettes?\b/g, 'zucchini'],
    [/\bcilantro\b/g, 'coriander'],
    [/\b(?:scallions?|green onions?|salad onions?)\b/g, 'spring onion'],
    [/\bshrimps?\b/g, 'prawn'],
    [/\barugula\b/g, 'rocket'],
    [/\b(?:silver ?beets?|swiss chard)\b/g, 'chard'],
    [/\b(?:snow peas?|mange[- ]?touts?)\b/g, 'snow pea'],
    [/\bcantaloupes?\b/g, 'rockmelon'],
    [/\bbeetroots?\b/g, 'beet'],
    [/\brutabagas?\b/g, 'swede'],
    [/\bpaw ?paws?\b/g, 'papaya'],
    [/\b(?:pak|bok) ch(?:oy|oi)\b/g, 'bok choy'],
    [/\b(?:wombok|napa cabbage)\b/g, 'chinese cabbage'],
    [/\b(?:witloof|belgian endive)\b/g, 'witlof'],
    [/\b(?:garbanzo beans?|garbanzos?)\b/g, 'chickpea'],
    [/\bfava beans?\b/g, 'broad bean'],
    [/\b(?:french|string) beans?\b/g, 'green bean'],
    [/\b(?:sweet ?corn|maize)\b/g, 'corn'],
    [/\bchil(?:e|i|ie)s?\b/g, 'chilli'],
    [/\byogurts?\b/g, 'yoghurt'],
    [/\bcatsup\b/g, 'ketchup'],
    [/\bbroth\b/g, 'stock'],
    [/\bbouillon\b/g, 'stock'],
    [/\bpeppercorns?\b/g, 'pepper'],
    [/\bsoured cream\b/g, 'sour cream'],
    [/\b(?:heavy|thickened|double|whipping|single|light|pouring) cream\b/g, 'cream'],
    [/\b(?:corn ?flour|corn ?starch)\b/g, 'cornstarch'],
    [/\ball[- ]?purpose flour\b/g, 'plain flour'],
    [/\bself[- ]ris(?:ing|en) flour\b/g, 'self raising flour'],
    [/\bself[- ]raising flour\b/g, 'self raising flour'],
    [/\b(?:bi-?carb(?:onate)? (?:of )?soda|carbonate of soda|baking soda)\b/g, 'baking soda'],
    [/\bblack treacle\b/g, 'molasses'],
    [/\b(?:powdered|confectioners'?) sugar\b/g, 'icing sugar'],
    [/\bsuperfine sugar\b/g, 'caster sugar'],
    [/\btomato pur[eé]e\b/g, 'tomato paste'],
    [/\bpur[eé]e\b/g, 'puree'],
    [/\bminced (beef|pork|lamb|chicken|turkey|veal)\b/g, '$1 mince'],
    [/\bground (beef|pork|lamb|chicken|turkey|veal)\b/g, '$1 mince'],
  ];

  // Words that turn an ingredient into a different product: chicken isn't chicken stock.
  // Pumpkin isn't pumpkin seeds, potato isn't sweet potato, milk isn't coconut milk.
  const DERIVED = new Set([
    'stock', 'broth', 'powder', 'sauce', 'paste', 'extract', 'essence', 'oil',
    'vinegar', 'flour', 'milk', 'cream', 'butter', 'syrup', 'ketchup', 'jam',
    'seed', 'pepita', 'spice', 'flake', 'pie', 'sour', 'coconut', 'almond', 'oat',
    'soy', 'condensed', 'evaporated', 'powdered', 'icing', 'liqueur', 'wine', 'spring',
    'bread', 'toast',   // garlic bread isn't garlic
  ]);

  const IRREGULAR = { leaves: 'leaf', loaves: 'loaf', halves: 'half', calves: 'calf', knives: 'knife', sheaves: 'sheaf' };
  function singular(word) {
    if (IRREGULAR[word]) return IRREGULAR[word];
    if (word.length > 4 && word.endsWith('ies')) return word.slice(0, -3) + 'y'; // berries
    if (word.length > 4 && /(oes|ches|shes|sses|xes)$/.test(word)) return word.slice(0, -2); // tomatoes
    if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1); // eggs
    return word;
  }

  // The same names are compared thousands of times in a search, so results are remembered.
  function remember(fn, limit) {
    const cache = new Map();
    return (key) => {
      let v = cache.get(key);
      if (v === undefined) {
        if (cache.size > limit) cache.clear();
        v = fn(key);
        cache.set(key, v);
      }
      return v;
    };
  }

  const normalize = remember(normalizeNow, 200000);
  function normalizeNow(name) {
    let s = String(name || '')
      .toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, ''); // jalapeño -> jalapeno
    for (const [pattern, replacement] of SYNONYMS) s = s.replace(pattern, replacement);
    return s
      .replace(/[^a-z\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .map(singular)
      .join(' ');
  }

  const tokens = remember(tokensNow, 200000);
  function tokensNow(name) {
    const all = normalize(name).split(' ').filter(Boolean);
    const meaningful = all.filter((w) => !NOISE.has(w));
    return meaningful.length ? meaningful : all;
  }

  // What a recipe's ingredient is, without notes: "Garlic (grated to a paste)" → "Garlic".
  // "Water or dashi" and "lemon/lime juice" give each alternative.
  const alternatives = remember(alternativesNow, 200000);
  function alternativesNow(name) {
    const core = String(name || '')
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .split(/\s[—–]\s|:/)[0];
    const parts = core.split(/\s+or\s+|\s*\/\s*/i).map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return [String(name || '')];
    // "Turkey or chicken broth" also means "turkey broth".
    const last = parts[parts.length - 1].split(',')[0].trim().split(/\s+/);
    if (parts.length > 1 && last.length > 1) {
      const noun = last[last.length - 1];
      for (const p of parts.slice(0, -1)) if (!/\s/.test(p)) parts.push(p + ' ' + noun);
    }
    return parts;
  }

  // A short label: "Waxy potatoes (Yukon Gold), peeled and sliced" → "Waxy potatoes".
  function shortName(name) {
    return String(name || '')
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .split(/\s[—–]\s|:|,\s*(?=(?:peeled|sliced|chopped|diced|cut|crushed|grated|minced|halved|quartered|trimmed|drained|rinsed|softened|melted|beaten|at|finely|thinly|roughly|to|for|plus|about|or|if|cored|seeded|deseeded|torn|shredded)\b)/i)[0]
      .replace(/\s+/g, ' ')
      .replace(/[\s,;.]+$/, '')
      .trim() || String(name || '');
  }

  // "chicken" matches "chicken breast" and "chicken breast" matches "chicken":
  // one name's words all appear in the other, and the extra words don't make it a
  // different product.
  // Leaves, flowers and shoots are a different ingredient from the plant's usual part:
  // pumpkin leaves aren't pumpkin, zucchini flowers aren't zucchini. Except for plants whose
  // leaves are what you'd normally buy: basil leaves are basil.
  const PLANT_PARTS = new Set(['leaf', 'flower', 'blossom', 'shoot', 'tendril', 'vine']);

  // Meat, poultry and fish. A purée of these is a prepared dish, not the ingredient (a vegetable or
  // fruit purée is still the vegetable: pumpkin purée is pumpkin). Also what makes a dish a main.
  const MEAT_AND_FISH = new Set([
    'beef', 'steak', 'veal', 'lamb', 'mutton', 'pork', 'ham', 'bacon', 'gammon', 'sausage', 'chicken',
    'fowl', 'hen', 'capon', 'pullet', 'turkey', 'duck', 'duckling', 'goose', 'pigeon', 'squab', 'quail',
    'pheasant', 'partridge', 'grouse', 'rabbit', 'hare', 'venison', 'game', 'goat', 'kid', 'meat', 'mince',
    'kidney', 'liver', 'tongue', 'tripe', 'sweetbread', 'oxtail', 'brisket', 'sirloin', 'cutlet', 'chop',
    'fish', 'salmon', 'cod', 'haddock', 'whiting', 'sole', 'plaice', 'turbot', 'halibut', 'mackerel',
    'herring', 'trout', 'tuna', 'sardine', 'anchovy', 'eel', 'pike', 'perch', 'bream', 'snapper',
    'flounder', 'barramundi', 'flathead', 'whitebait', 'prawn', 'crab', 'lobster', 'crayfish', 'oyster',
    'mussel', 'clam', 'scallop', 'squid', 'octopus', 'calamari', 'shellfish', 'seafood', 'terrapin', 'turtle',
    // older and less common ones, found in the classic cookbooks
    'woodcock', 'snipe', 'plover', 'teal', 'widgeon', 'lark', 'ortolan', 'guinea', 'rib', 'sparerib', 'loin',
    'rump', 'shank', 'brisket', 'trotter', 'brain', 'giblet', 'offal', 'ox', 'calf', 'mutton', 'codfish',
    'catfish', 'swordfish', 'stockfish', 'shad', 'smelt', 'sprat', 'pilchard', 'roe', 'scrod', 'carp', 'tench',
    'skate', 'mullet', 'whitefish', 'dory', 'kingfish', 'bass', 'sturgeon', 'frog', 'chitterling', 'haggis',
  ]);
  const LEAFY = new Set([
    'basil', 'mint', 'parsley', 'coriander', 'sage', 'thyme', 'bay', 'curry', 'oregano', 'tarragon',
    'dill', 'rosemary', 'marjoram', 'sorrel', 'chive', 'lettuce', 'spinach', 'cabbage', 'kale',
    'celery', 'rocket', 'watercress', 'cress', 'chard', 'silverbeet', 'lemongrass', 'fenugreek',
    'lovage', 'chervil', 'savory', 'kaffir', 'makrut', 'pandan', 'shiso', 'herb', 'salad',
  ]);

  function namesMatch(a, b) {
    const x = tokens(a);
    const y = tokens(b);
    if (!x.length || !y.length) return false;
    const changes = (w, shared) => DERIVED.has(w)
      || (PLANT_PARTS.has(w) && !shared.some((s) => LEAFY.has(s)))
      || (w === 'puree' && shared.some((s) => MEAT_AND_FISH.has(s))); // chicken purée isn't chicken
    const within = (p, q) =>
      p.every((w) => q.includes(w)) && !q.some((w) => !p.includes(w) && changes(w, p));
    return within(x, y) || within(y, x);
  }

  // Does something you have (`have`) cover a recipe ingredient (`needed`)?
  const matchCache = new Map();
  // What something in YOUR list also covers, in the Australian sense: bottled "tomato sauce"
  // is ketchup, and "shallots" are spring onions. Only your list is read this way; a recipe's
  // "tomato sauce" stays a cooked sauce, an old book's mushroom or walnut ketchup isn't tomato,
  // and a recipe's shallot is still a shallot.
  const YOURS_ALSO = { 'tomato sauce': ['tomato ketchup'], shallot: ['spring onion'], butternut: ['butternut pumpkin'] };

  // What else a name in your list covers ("shallot" → spring onion).
  function alsoCovers(name) {
    return YOURS_ALSO[normalize(name)] || [];
  }

  function ingredientMatches(have, needed) {
    const key = have + '\u0000' + needed;
    let v = matchCache.get(key);
    if (v === undefined) {
      if (matchCache.size > 500000) matchCache.clear();
      v = STRICT.has(normalize(have)) ? basicMatches(have, needed) : alternatives(needed).some((alt) => namesMatch(have, alt));
      if (!v) v = (YOURS_ALSO[normalize(have)] || []).some((also) => alternatives(needed).some((alt) => namesMatch(also, alt)));
      matchCache.set(key, v);
    }
    return v;
  }

  // Is a recipe ingredient one of your basics? Stricter than ingredientMatches.
  function basicMatches(basic, needed) {
    const b = tokens(basic);
    if (!b.length) return false;
    return alternatives(needed).some((alt) => {
      const t = tokens(shortName(alt));
      return b.every((w) => t.includes(w)) && t.every((w) => b.includes(w) || BASIC_MODIFIERS.has(w));
    });
  }

  // Is a recipe ingredient covered by your basics? "Salt and pepper" needs both.
  function coveredByBasics(basics, needed) {
    const covers = (b, part) => basicMatches(b, part)
      || (YOURS_ALSO[normalize(b)] || []).some((also) => namesMatch(also, part));
    return alternatives(needed).some((alt) =>
      alt.split(/\s+(?:and|&)\s+/i).every((part) => basics.some((b) => covers(b, part))));
  }

  // "Red pepper" is a capsicum in modern British and American recipes, but cayenne in old ones
  // ("a few grains of red pepper") and chilli flakes in "crushed red pepper". It counts as a
  // capsicum only when it's clearly the vegetable: counted ("2 red peppers") or prepared
  // ("sliced", "stuffed"). Green, yellow and orange peppers are the vegetable unless there's a
  // spice clue; a plain "red pepper" is the spice.
  const COLOUR_PEPPER = /\b(red|green|yellow|orange|sweet)\s+peppers?\b(?!\s*(?:flakes?|corns?|sauce|paste|powder))/i;
  const SPICE_CLUE = /\b(?:cayenne|flakes?|crushed|ground|powder(?:ed)?|dried|grains?|dash|pinch|sprinkl\w*|to taste|a little|saltspoon\w*|teaspoon\w*|tea-spoon\w*|tsp|tablespoon\w*|table-spoon\w*|tbsp|dessert-?spoon\w*|spoonful\w*)\b/i;
  const VEG_CLUE = /\b(?:sliced|chopped|diced|stuffed|roasted|seeded|deseeded|halved|quartered|strips?|rings?|cut|large|medium|small|whole|fresh|cored)\b/i;
  const COUNT = /^\s*(?:\d+(?:[.\/]\d+)?|[½¼¾]|a|an|one|two|three|four|five|six|half)\s*(?:large|medium|small|whole)?\s*$/i;

  const nameOfNow = remember((key) => {
    const [name, measure] = key.split('\u0000');
    const m = name.match(COLOUR_PEPPER);
    if (!m) return name;
    const text = `${name} ${measure}`;
    const veg = !SPICE_CLUE.test(text)
      && (COUNT.test(measure) || VEG_CLUE.test(name) || /^(green|yellow|orange|sweet)$/i.test(m[1]));
    return veg ? name.replace(COLOUR_PEPPER, 'capsicum') : name;
  }, 50000);

  // The name a recipe ingredient is matched by.
  // A source can say what an ingredient is for matching (`match`), separately from how the
  // recipe words it: the classic cookbooks' "Squash" is matched as pumpkin.
  function nameOf(ing) {
    if (ing.match) return ing.match;
    return nameOfNow(`${ing.name || ''}\u0000${ing.measure || ''}`);
  }

  // Garnishes and things served alongside: "cream for drizzling", "garlic bread for dunking".
  const OPTIONAL = new RegExp(String.raw`\boptional\b|\b(?:to|for)\s+(?:serve|serving|garnish(?:ing)?|drizzl(?:e|ing)|dunk(?:ing)?|dip(?:ping)?|sprinkl(?:e|ing)|scatter(?:ing)?|decorat(?:e|ing|ion)|top(?:ping)?|finish(?:ing)?|accompany|the table)\b|\bgarnish\b|\bon the side\b`, 'i');
  function isOptional(ing) {
    return ing.optional === true || OPTIONAL.test(ing.name || '') || OPTIONAL.test(ing.measure || '');
  }

  /*
   * recipe: { ingredients: [{ name, measure, have?, optional? }] }
   * Returns each ingredient tagged as 'have' | 'optional' | 'staple' | 'need'.
   * A source that matches ingredients itself (Spoonacular) sets `have`; otherwise we match.
   * Only 'need' counts as something to buy.
   */
  function classifyIngredients(recipe, pantry, basics) {
    const myBasics = basics || [];
    return recipe.ingredients.map((ing) => {
      // A source's own "you have this" is trusted; otherwise we check ourselves, because a
      // source is only searched with your main ingredients.
      const status = ing.subRecipe ? 'recipe'                 // made from another of the book's recipes
        : ing.have === true ? 'have' : statusOf(ing, pantry, myBasics);
      return Object.assign({}, ing, { status });
    });
  }

  function rest(ing, basics) {
    if (isOptional(ing)) return 'optional';
    if (basics && coveredByBasics(basics, nameOf(ing))) return 'staple';
    return 'need';
  }

  // "Kosher salt and vanilla extract" is only covered if both parts are.
  function statusOf(ing, pantry, basics) {
    // Parts that only describe ("nonfat and low-sodium broth", "peeled and cubed") are ignored.
    const describes = (part) => normalize(part).split(' ').every((w) => !w || NOISE.has(w) || BASIC_MODIFIERS.has(w));
    const parts = shortName(nameOf(ing)).split(/\s+(?:and|&)\s+/i).filter((p) => p && !describes(p));
    if (parts.length > 1) {
      const has = parts.map((part) => pantry.some((p) => ingredientMatches(p, part)));
      const covered = parts.every((part, i) => has[i] || coveredByBasics(basics, part));
      if (covered) return has.some(Boolean) ? 'have' : 'staple';
      return isOptional(ing) ? 'optional' : 'need';
    }
    if (pantry.some((p) => ingredientMatches(p, nameOf(ing)))) return 'have';
    return rest(ing, basics);
  }

  // Several sources can carry the same recipe. Keep the first of each name.
  function dedupe(recipes) {
    const seen = new Set();
    return recipes.filter((r) => {
      const key = r.dedupeKey || normalize(r.name); // books may share dish names, so they say what counts
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  const GROUP_TITLES = [
    'Make it now',
    'Buy 1 ingredient',
    'Buy 2 ingredients',
    'Buy 3 ingredients',
  ];

  // Seasonings and fats that go into almost everything. They count as things you have,
  // but a recipe that only uses these isn't a match for your ingredients.
  const MINOR = new Set(['butter', 'margarine', 'ghee', 'lard']);

  /*
   * Your main ingredients: the ones a recipe should be built around. Leaves out salt,
   * pepper, oil, water, sugar, flour, butter and anything in your basics. If everything you
   * listed is minor, all of it counts.
   */
  function mainIngredients(pantry, basics) {
    const mains = pantry.filter((p) => {
      const n = normalize(p);
      return !STRICT.has(n) && !MINOR.has(n) && !coveredByBasics(basics || [], p);
    });
    return mains.length ? mains : pantry.slice();
  }

  /*
   * Puts recipes into four groups by how many ingredients you'd need to buy (0–3).
   * A recipe must use at least one of your main ingredients; ones it doesn't use are
   * ignored. Recipes missing more than 3 are left out. Within a group, the closest matches
   * come first: recipes that use more of the ingredients you listed, then more of your main
   * ones, then simpler ones. A recipe using just one of yours comes last.
   *
   * Two more rules:
   *  - A recipe with more than twice as many ingredients as it takes from the ingredients
   *    you listed is left out. Basics (salt, pepper… whatever is in your basics, even if you
   *    also listed it) and optional ingredients don't count on either side.
   *  - A recipe must use at least 2 of the ingredients you listed (or your only one), not
   *    counting basics. Together with the rule above, at least half of every recipe is yours,
   *    however long your list is.
   *  - options.main: the ingredient you chose as the main one. Only recipes using it are shown.
   */
  // A recipe's own ingredients, without the other recipes it's made from.
  function ingredientsOf(recipe) {
    return recipe.ingredients.filter((i) => !i.subRecipe);
  }

  // Old cookbooks mix advice in with their recipes: "A Hint for Pork Pie", "Suggestions for
  // Cooking Root Vegetables", "How to Buy Meat Economically". These aren't dishes.
  const NOT_A_RECIPE = /^(?:a\s+|some\s+|general\s+|useful\s+|more\s+|further\s+|additional\s+|important\s+)?(?:hints?|tips?\b(?![\s-]*top)(?!\s+of\b)|notes?|remarks?|observations?|suggestions?|advice|cautions?|general directions?|directions for|rules? for (?!under|upper)|how to (?:buy|choose|select|tell|know|judge)|to (?:choose|select|tell|know|judge)\b)/i;
  // More of what old books mix in: margin notes, back matter, household management, cleaning,
  // pests, beauty and medicine. Recipes for invalids are real recipes and stay.
  const NOT_A_DISH = new RegExp([
    String.raw`^\[sidenote`,
    String.raw`^(?:advertisements?|errata|finis|glossary|index|preface|contents|introduction|appendix)(?:$|[\s.:]+(?:of|to)\b)|^recipes?$`,
    String.raw`^(?:duties of|varieties of|kinds of|seasons? (?:for|of)\b|season\b|prices?\b|explanation|household (?:hints|stock)|a? ?bills? of fare|weights and measures|consideration of|diet lists|time-?table|housekeepers'? time|infant feeding|trees for)`,
    String.raw`^the (?:dairy|larder|infant|kitchen|pantry|store-?room|cook|housekeeper)$`,
    String.raw`^to (?:remove (?:freckles|tan|wrinkles|stains?|grease|ink|mildew)|take out|destroy|expel|exterminate|kill (?:the|ants|flies|rats|moths)|get rid of|cleanse vials)`,
    String.raw`\b(?:remed(?:y|ies)|cure for|liniments?|salves?|ointments?|poultices?|plasters?|pomades?|perfumes?|cologne|tooth-?ache|tooth-?powder|cholera|dysentery|colic|chilblains|freckles|wrinkles|rheumatism|coughs?)\b`,
    String.raw`^(?:relief for|corns|ants|flies|moths|rats|mice|bugs|bed-?bugs|cockroaches|black lace)$`,
    String.raw`\bsmelling salts\b`,
    // Website round-ups and articles: "40 Best Game Day Recipes", "How Long to Boil Chicken Thighs".
    String.raw`^(?:the\s+|our\s+)?\d+\+?\s+(?:[\w'’&-]+\s+){0,6}(?:recipes|ideas|dishes|meals|dinners|ways)\b`,
    String.raw`^(?:how long|how much|what (?:is|are|to)|why |is it |can you |do you |the best way to store)\b`,
  ].join('|'), 'i');

  // "Tea, Coffee, Etc" or "Pies, Puddings, Etc" is a chapter. "Beef Steak or Chops, Etc" and
  // "Stuffing for Tomatoes, Green Peppers, Etc" are recipes.
  function chapterList(name) {
    const m = name.match(/^(.*?),?\s*etc\.?(?:,?\s*etc\.?)?$/i);
    if (!m) return false;
    const body = m[1];
    if (/\b(?:for|with|from|of|in|or|and|to|au|aux|à|a la|de|du|on)\b/i.test(body)) return false;
    return body.includes(',') || body.split(/\s+/).length <= 3;
  }

  function isNotARecipe(recipe) {
    const name = String(recipe.name || '').trim();
    // "* Comati. Furnished with a ring, etc": a field guide's description, not a dish.
    // "Tea, Coffee, Etc": a chapter, not a recipe (but "Paste for Meat Pies, Etc" is one).
    return NOT_A_RECIPE.test(name) || NOT_A_DISH.test(name) || /^[*†‡§]/.test(name)
      || chapterList(name);
  }

  function groupRecipes(recipes, pantry, basics, maxMissing, options) {
    const main = options && options.main;
    const myBasics = basics || [];
    const listed = pantry.filter((p) => !coveredByBasics(myBasics, p));      // your list, without basics
    const mains = mainIngredients(pantry, basics);
    const limit = maxMissing == null ? 3 : maxMissing;
    const groups = [];
    for (let i = 0; i <= limit; i++) {
      groups.push({ missing: i, title: GROUP_TITLES[i] || `Buy ${i} ingredients`, recipes: [] });
    }
    for (const recipe of recipes) {
      if (isNotARecipe(recipe)) continue;
      const items = classifyIngredients(recipe, pantry, basics);
      const need = items.filter((i) => i.status === 'need');
      const used = items.filter((i) => i.status === 'have').length;
      if (need.length > limit) continue;
      if (main && !ingredientsOf(recipe).some((i) => ingredientMatches(main, nameOf(i)))) continue;
      const counted = items.filter((i) => i.status !== 'optional' && i.status !== 'staple' && i.status !== 'recipe' && !coveredByBasics(myBasics, nameOf(i)));
      const fromYours = counted.filter((i) => i.status === 'have').length;
      if (counted.length > 2 * fromYours) continue;
      const usesListed = listed.filter((p) => ingredientsOf(recipe).some((i) => ingredientMatches(p, nameOf(i)))).length;
      if (usesListed < Math.min(2, listed.length)) continue;
      const usedMain = mains.filter((m) => ingredientsOf(recipe).some((i) => ingredientMatches(m, nameOf(i)))).length;
      if (usedMain === 0) continue;
      const usedYours = pantry.filter((p) => ingredientsOf(recipe).some((i) => ingredientMatches(p, nameOf(i)))).length;
      groups[need.length].recipes.push({ recipe, items, need, used, usedMain, usedYours });
    }
    // Between equally close recipes, ones using your less common ingredients come first:
    // for pumpkin and onion, a pumpkin dish before one more onion dish.
    const uses = new Map(pantry.map((p) => [p, 0]));
    for (const g of groups) for (const e of g.recipes) for (const p of pantry) if (ingredientsOf(e.recipe).some((i) => ingredientMatches(p, nameOf(i)))) uses.set(p, uses.get(p) + 1);
    const total = groups.reduce((n, g) => n + g.recipes.length, 0) + 1;
    for (const g of groups) {
      for (const e of g.recipes) {
        e.rarity = pantry.reduce((sum, p) => sum + (ingredientsOf(e.recipe).some((i) => ingredientMatches(p, nameOf(i))) ? Math.log(total / (1 + uses.get(p))) : 0), 0);
      }
      g.recipes.sort((x, y) => y.usedYours - x.usedYours
        || y.rarity - x.rarity
        || y.usedMain - x.usedMain
        || y.used - x.used
        || x.recipe.ingredients.length - y.recipe.ingredients.length
        || x.recipe.name.localeCompare(y.recipe.name));
    }
    return groups;
  }

  const STEP_LABEL = /^\s*(step\s*\d+\s*[:.)-]?|\d+\s*[.):-]|\d+\s*$)\s*/i;

  function sentences(text) {
    return text.match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/g)?.map((s) => s.trim()).filter(Boolean) || [];
  }

  /*
   * Recipe sites write instructions as numbered lines, "STEP 1" headings, or one long
   * paragraph. This returns a clean list of steps in every case.
   */
  function splitSteps(instructions) {
    const lines = String(instructions || '')
      .replace(/\r/g, '')
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean);

    let steps = [];
    for (const line of lines) {
      const text = line.replace(STEP_LABEL, '').replace(/^[-•*▢]\s*/, '').trim();
      if (text) steps.push(text);
    }

    // Also split "1. Do this. 2. Do that." written on one line.
    steps = steps.flatMap((s) => s.split(/\s(?=\d+\.\s+[A-Z])/).map((p) => p.replace(STEP_LABEL, '').trim()));

    // One wall of text: break it into steps of about two sentences.
    if (steps.length === 1 && steps[0].length > 280) {
      const parts = sentences(steps[0]);
      steps = [];
      for (let i = 0; i < parts.length; i += 2) steps.push(parts.slice(i, i + 2).join(' '));
    }
    return steps.filter(Boolean);
  }

  // ---- courses: main, side, soup… -----------------------------------------------------

  const COURSES = [
    { id: 'main', label: 'Mains' },
    { id: 'soup', label: 'Soups' },
    { id: 'side', label: 'Sides' },
    { id: 'starter', label: 'Starters' },
    { id: 'sauce', label: 'Sauces & extras' },
    { id: 'dessert', label: 'Desserts & baking' },
    { id: 'other', label: 'Other' },
  ];
  const DEFAULT_COURSES = ['main', 'soup'];

  // What a recipe's name says it is. These are reliable, so they win over other clues.
  const NAME_COURSE = [
    ['other', /\b(?:to (?:pickle|preserve|pot|cure|dry|keep|bottle|candy)|pickled?|preserved?|wine|punch|cordial|lemonade|shrub|negus|posset|tea\b|coffee|cocoa|beer|ale\b|liqueur|cocktail drink|beverage)\b/],
    ['sauce', /\b(?:sauce|gravy|dressing|stuffing|forcemeat|marinade|glaze|stock\b|court[- ]bouillon|garnish(?:ing)?|relish|chutney|ketchup|catsup|mayonnaise|vinaigrette|seasoning|roux|batter\b|frosting|icing|filling|mirepoix|aspic|brine|essence|fumet|panada|farce|quenelle mixture)\b|^\w+(?:\s\w+)? butter$|\bbutter (?:à|a) la\b/],
    ['dessert', /\b(?:cakes?|puddings?|tarts?|tartlets?|cookies?|biscuits?|shortbread|scones?|muffins?|buns?|doughnuts?|ice[- ]cream|ices?\b|sorbet|sherbet|blanc-?mange|custard|trifle|meringues?|compote|charlotte|mousse|fudge|candy|candies|toffee|caramel|brittle|marmalade|jam\b|jelly|gingerbread|pastry|eclairs?|macaroons?|wafers?|crumble|cobbler|sweets?\b|bread\b|rolls?\b|loaf cake|crullers?|waffles?|pancakes?|griddle[- ]cakes?|syllabub|junket|bonbons?|kisses|drops\b)\b/],
    ['soup', /\b(?:soup|broth|consomm[eé]|potage|bisque|chowder|gumbo|mulligatawn\w*|borscht|minestrone|bouillabaisse|purée of|puree of)\b/],
    // Starters, which Australians call entrées. (Old cookbooks' "entrées" are meat dishes, so they're
    // judged like any other dish.)
    ['starter', /\b(?:canap[eé]s?|hors d.?oeuvres?|appetizers?|appetisers?|dips?\b|p[aâ]t[eé]\b|terrines?|crostini|bruschetta|antipast[oi]|amuse|savou?ry\b|savou?ries|devilled|deviled|toasts?\b|sandwich(?:es)?)\b/],
  ];
  const SWEET_PIE = /\b(?:apple|cherry|lemon|pumpkin|squash|mince ?meat|custard|cream|berry|berries|peach|apricot|rhubarb|plum|pear|fruit|chocolate|pecan|sweet potato|kumara|banana|raisin|cranberry|gooseberry|currant)\b.*\bpies?\b|\bpies?\b.*\b(?:apple|cherry|lemon)\b/;
  const SWEET = /\b(?:sugar|honey|syrup|treacle|molasses|jam|chocolate|cocoa|marmalade|jelly|icing|caster|sweetening)\b/;
  const VEG_MAIN = /\b(?:eggs|omelets?|omelettes?|frittata|quiche|souffl[eé]|loaf|cutlets?|roast|curry|stew|casserole|risotto|pilaf|pilau|pilaff|pasta|macaroni|spaghetti|noodles?|lasagne|lasagna|gnocchi|ravioli|pies?|tart\b|flan|pizza|rarebit|fondue|croquettes?|patties|rissoles?|burgers?|goulash|ragout|ragoût|hash|scramble|fritters?|timbales?|dumplings?|chilli|chili|tacos?|enchiladas?|paella|jambalaya|kedgeree|biryani|dal|dhal)\b/;
  const VEG_PROTEIN = /\b(?:lentils?|chickpeas?|split peas?|haricot|beans?|nuts?|tofu|eggs?|cheese|macaroni|rice)\b/;

  // A source's own label (a chapter, a category, a dish type) as one of COURSES.
  function courseFromLabel(label) {
    const l = String(label || '').toLowerCase();
    if (!l) return '';
    if (/side|vegetable|salad|potato|grain|rice dishes|cereal/.test(l)) return 'side';
    if (/soup|broth|potage|consomm/.test(l)) return 'soup';
    if (/starter|appeti|hors|snack|finger|antipast|savou?r/.test(l)) return 'starter';
    if (/sauce|gravy|gravies|dressing|condiment|stuffing|forcemeat|garnish|stock|marinade|spread|dip|seasoning|spice/.test(l)) return 'sauce';
    if (/dessert|pudding|cake|cookie|biscuit|pastry|pastries|pie|sweet|confection|candy|ice|cream|jell|baking|baked goods|bread|scone|muffin|tart/.test(l)) return 'dessert';
    if (/drink|beverage|cocktail|preserve|pickle|jam|canning|invalid|condiment/.test(l)) return 'other';
    if (/main|dinner|lunch|meat|beef|chicken|poultry|game|fish|seafood|lamb|mutton|pork|veal|goat|pasta|vegetarian|vegan|egg|cheese|breakfast|made dish|curr|protein/.test(l)) return 'main';
    return '';
  }

  /*
   * Which course a recipe is: main, soup, side, starter, sauce (and other extras), dessert (and
   * baking) or other. Its name decides when it's clear ("…Sauce", "…Pudding"); then the source's
   * label (recipe.courseHint: a book chapter, a category, a dish type); then its ingredients:
   * meat, poultry or fish, or a vegetarian main (omelette, curry, lentils…), make a main; a dish
   * of vegetables or grains is a side.
   */
  function courseOf(recipe) {
    const name = String(recipe.name || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); // consommé → consomme
    const ings = ingredientsOf(recipe).map((i) => normalize(nameOf(i))).join(' | ');
    const hasMeat = ings.split(/[ |]+/).some((w) => MEAT_AND_FISH.has(w));
    const nameHasMeat = normalize(name.replace(/\bsweet ?breads?\b/g, 'sweetbread').replace(/\bspare[- ]?ribs?\b/g, 'sparerib'))
      .split(' ').some((w) => MEAT_AND_FISH.has(w));

    if (/\bsalads?\b/.test(name)) return nameHasMeat ? 'main' : 'side';
    if (/\bpies?\b/.test(name) && !SWEET_PIE.test(name)) return 'main';            // meat and savoury pies
    const plainName = name.replace(/\bsweet ?breads?\b/g, 'sweetbreads');            // offal, not sweet bread
    for (const [course, pattern] of NAME_COURSE) {
      if (!pattern.test(plainName)) continue;
      if (course === 'sauce' && nameHasMeat && /\b(?:and|with)\b/.test(name)) return 'main';    // turkey and dressing
      if (course === 'dessert' && /\bbread\b/.test(name) && /\bsauce\b/.test(name)) return 'sauce';
      if (course === 'dessert' && nameHasMeat) return 'main';                       // steak and kidney pudding, sausage rolls
      if (course === 'dessert' && !SWEET.test(ings)
        && /\b(?:puddings?|tarts?|tartlets?|custards?|souffle|pancakes?|fritters?)\b/.test(name)
        && /\b(?:onion|cheese|tomato|leek|mushroom|spinach|potato|vegetable|egg|eggs|corn|savou?ry)\b/.test(name)) return 'main'; // onion tart
      if (course === 'starter' && nameHasMeat && /\b(?:toasts?|sandwich)/.test(name)) return 'starter';
      return course;
    }
    if (/\b(?:pie|pies)\b/.test(name)) return 'dessert';                           // sweet pies

    // A dish named after meat or fish, or a main-dish word, is a main whatever chapter it sits in:
    // chapters are clues, and a book's next chapter heading is sometimes missed.
    if (nameHasMeat || VEG_MAIN.test(name)) return 'main';

    let hint = recipe.courseHint || '';
    if (hint === 'dessert' && !SWEET.test(ings)) hint = '';                            // nothing sweet in it
    // A "main" chapter only counts if something makes the dish a main: a book's next chapter
    // heading can be missed, and "Boiled Squash" is still a side.
    if (hint === 'main' && !hasMeat && !(VEG_PROTEIN.test(ings) && ingredientsOf(recipe).length >= 4)) hint = '';
    if (hint) return hint;

    if (hasMeat || nameHasMeat || VEG_MAIN.test(name)) return 'main';
    if (VEG_PROTEIN.test(ings) && ingredientsOf(recipe).length >= 4) return 'main';
    return 'side';
  }

  const api = {
    DEFAULT_BASICS, normalize, tokens, alternatives, ingredientMatches, alsoCovers, basicMatches, coveredByBasics, isOptional, isNotARecipe, shortName, mainIngredients, nameOf,
    classifyIngredients, groupRecipes, splitSteps, dedupe, COURSES, DEFAULT_COURSES, courseOf, courseFromLabel,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RecipeCore = api;
})(typeof self !== 'undefined' ? self : this);
