// Browser check of the recipe reader on different kinds of page: node test/browser_extract.e2e.js (needs Playwright).
const { chromium } = require('playwright');
const My = require('../js/myrecipes.js');
const pages = {
  'json-ld normal': `<script type="application/ld+json">{"@type":"Recipe","name":"Soup","recipeIngredient":["1 pumpkin","1 onion"],"recipeInstructions":[{"@type":"HowToStep","text":"Cook."}]}</script><h1>Soup</h1>`,
  'json-ld objects (HowToSupply)': `<script type="application/ld+json">{"@graph":[{"@type":"WebPage"},{"@type":"Recipe","name":"Slushy","recipeIngredient":[{"@type":"HowToSupply","name":"2 cups frozen berries"},{"@type":"HowToSupply","name":"1 cup cream"}],"recipeInstructions":"Blend.\\nPour."}]}</script>`,
  'json-ld without ingredients + page lists': `<script type="application/ld+json">{"@type":"Recipe","name":"Berry Pavlova Slushy","image":"https://x/y.jpg"}</script>
    <nav><ul><li>Home</li><li>Shop</li></ul></nav><h1>Berry Pavlova Slushy</h1>
    <h2>Ingredients</h2><h3>Slushy</h3><ul><li>500g frozen mixed berries</li><li>2 tbsp honey</li></ul><h3>Vanilla cream float</h3><ul><li>300ml thickened cream</li><li>1 tsp vanilla</li><li>Crushed meringue, to serve</li></ul>
    <h2>Method</h2><ol><li>Blend berries and honey.</li><li>Whip cream with vanilla.</li><li>Top slushy with cream.</li></ol>
    <h2>You might also like</h2><ul><li>Pavlova</li></ul><footer><ul><li>Contact</li></ul></footer>`,
  'no json-ld, paragraphs method': `<h1>Easy Fried Rice</h1><p><strong>Ingredients:</strong></p><ul><li>2 cups cooked rice</li><li>2 eggs</li><li>1 cup peas</li></ul><p><strong>Method</strong></p><p>Heat a wok.</p><p>Fry the egg, add rice and peas.</p><h3>Notes</h3><p>Use cold rice.</p>`,
  'tabs': `<h1>Choc Mousse</h1><div class="tabs"><button>Ingredients</button><button>Method</button></div><div class="panel"><ul><li>200g chocolate</li><li>3 eggs</li></ul></div><div class="panel" style="display:none"><ol><li>Melt chocolate.</li><li>Fold in eggs.</li></ol></div>`,
  'ingredients as lines in divs': `<script type="application/ld+json">{"@type":"Recipe","name":"Berry Pavlova Slushy"}</script>
    <h1>Berry Pavlova Slushy With Vanilla Cream Float</h1><div class="tabs"><span>Ingredients</span></div>
    <div class="ing"><div><span>500g</span> <span>frozen mixed berries</span></div><div><span>2 tbsp</span> <span>honey</span></div><div>300ml thickened cream</div></div>
    <div><h4>Method</h4><div><p>Blend berries with honey.</p><p>Whip the cream and spoon on top.</p></div></div>
    <div><h3>Shop the recipe</h3><div>Blender $99</div></div>`,
  'Kitchen Warehouse style': `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Recipe","name":"Berry Pavlova Slushy with Vanilla Cream Float","image":"https://x/y.jpg"}</script>
    <nav><ul><li>Home</li><li>Recipes and tips</li></ul></nav><h1>Berry Pavlova Slushy With Vanilla Cream Float</h1>
    <div class="ingredients"><div class="head"><span>10</span> <span>Ingredients</span></div>
      <div class="row"><p>350mL Old Young's Pavlova Vodka, chilled</p></div><div class="row"><p>200g frozen mixed berries</p></div>
      <div class="row"><p>1 cup cranberry juice, chilled</p></div><div class="row"><p>½ cup simple syrup (see tip)</p></div>
      <div class="row"><p>1 cup thickened cream, chilled</p></div><div class="row"><p>Freeze-dried strawberries, finely grated</p></div></div>
    <h2>Method</h2>
    <div class="step"><span class="n">1</span><h3>Step 01</h3><p>Place the vodka, frozen berries, cranberry juice, simple syrup, lime juice and cold water in a blender. Blend until smooth.</p></div>
    <div class="step"><span class="n">2</span><h3>Step 02</h3><p>Pour into the slushy maker and select the slushy setting.</p></div>
    <div class="step"><span class="n">3</span><h3>Step 03</h3><p>Whip the cream, icing sugar and vanilla until soft peaks form.</p></div>
    <div class="tip"><p>Recipe tip</p><p>To make the simple syrup, stir equal quantities of caster sugar and water.</p></div>
    <h2>Categories</h2><a>Non-alcoholic drinks</a><h2>Tags</h2><a>Christmas</a>`,
  'not a recipe': `<h1>Shop sale</h1><ul><li>Pans</li></ul>`,
};
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const [name, html] of Object.entries(pages)) {
    await page.setContent('<!doctype html><html><body>' + html + '</body></html>');
    const out = await page.evaluate(My.extractorCode());
    const d = out ? JSON.parse(out) : null;
    console.log('##', name, '→', d ? JSON.stringify({ n: d.n, i: d.i, s: d.s }) : 'null');
    if (d) console.log('   saves:', !!My.save(d, { storage: { getItem: () => '[]', setItem: () => {} } }));
  }
  await browser.close();
})();
