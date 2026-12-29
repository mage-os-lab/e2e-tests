import { expect, test } from '../fixtures';
import { newProduct } from '../data';
import { productUrl } from '../storefront/luma';
import { shop } from '../storefront/shop';
import { asShopper } from '../storefront/support';
import { productForm, productGridPage } from './catalog';
import { adminGrid, adminPage, adminUrl } from './support';

/**
 * The spec that crosses the most seams in the application, and the reason the
 * admin is worth gating a release on at all.
 *
 * Saving one simple product in the admin form exercises the UI component form
 * and its validation, the EAV write path, the attribute set defaults, the
 * stock item, the url rewrite generation and the indexers that make a product
 * salable. Buying it afterwards proves all of that reached the storefront.
 * Each of those has broken in a Magento release at some point, and none of
 * them is visible from a storefront-only smoke test against a seeded catalog:
 * fixtures are written straight to the database, so they skip the entire write
 * path this spec is about.
 */

test.describe('Creating a product in the admin', () => {
    // Longer than the suite's 120s, because the save below can take minutes on
    // its own the first time a store ever performs one; see firstSaveTimeout
    // in catalog.ts.
    test.setTimeout(300_000);

    test('@admin creates a simple product and sells it', async ({ page }) => {
        const { body, pageTitle } = adminPage(page);
        const form = productForm(page);
        const product = newProduct();

        await test.step('the admin offers a new product form', async () => {
            await form.openNew();

            await expect(body).toHaveClass(form.bodyClass);
            // The form is a UI component too: these fields are rendered by
            // Knockout, so finding them is already a statement that the form
            // bootstrapped rather than that a page was served.
            await expect(form.name).toBeVisible();
            await expect(form.sku).toBeVisible();
            await expect(form.price).toBeVisible();
        });

        await test.step('the form accepts a simple product', async () => {
            // productForm().fill() says why the name goes first and the sku
            // last: the name is imported into the sku on blur.
            await form.fill(product);

            // The field holds exactly what was typed, nothing imported around
            // it. Without this the spec cannot tell which product it made.
            await expect(form.sku).toHaveValue(product.sku);
        });

        await test.step('the url key is set explicitly', async () => {
            // Magento would derive one from the name, and this spec could
            // guess at that transformation. Setting it means the storefront
            // step below is a statement about url rewrites rather than a guess
            // about how a name becomes a url.
            await form.setUrlKey(product.urlKey);
            // url_key is imported from the name by the same handler as sku,
            // so it gets the same guard.
            await expect(form.urlKey).toHaveValue(product.urlKey);
        });

        await test.step('saving the product reports success', async () => {
            await form.save();

            await expect(form.savedMessage).toContainText('You saved the product.');
            // On the edit form for a product with an id: the save redirected
            // to a persisted entity rather than re-rendering the new form with
            // the values still in it.
            await expect(body).toHaveClass(form.savedBodyClass);
            await expect(page).toHaveURL(/catalog\/product\/edit\/id\/\d+/);
            await expect(pageTitle).toContainText(product.name);
            // What was persisted, read back off the edit form: the sku the
            // spec asked for, not one the form composed on its way past.
            await expect(form.sku).toHaveValue(product.sku);
        });

        await test.step('the grid finds the product by its sku', async () => {
            const grid = adminGrid(page, productGridPage.component);

            await page.goto(adminUrl(productGridPage.route));
            await grid.ready();
            await grid.startUnfiltered();
            await grid.filterBy('sku', product.sku);

            // Exactly one, unlike the grid spec's LIKE filter caveat: this sku
            // is unique to this attempt, so anything else here means the grid
            // is showing rows that do not match its own filter.
            await expect.poll(() => grid.recordsFound()).toBe(1);
            // The cell equals the sku rather than containing it. The filter is
            // a LIKE, so a product whose sku merely ends with this one would
            // satisfy a contains assertion -- which is exactly how a mangled
            // sku passed this spec before.
            const skuColumn = await grid.columnIndex('SKU');
            await expect(grid.column(skuColumn).first()).toHaveText(product.sku);

            // The grid remembers filters per admin user, so leaving this one
            // applied would change what every later run of the grid spec sees.
            await grid.clearFilters();
        });

        const storefront = shop(page);

        await test.step('the storefront serves the product it has never seen', async () => {
            // Straight to the url key, with no catalog navigation: a url
            // rewrite that was not generated is a 404 here, which is precisely
            // the failure worth reporting. Finding the product through a
            // category listing would additionally depend on the category
            // assignment and the catalog search index, and would report all
            // three as one red.
            // From here on this is a shopper, not the administrator who
            // saved the product: the add-to-cart below posts a form key, and
            // the admin session's is not the one to post. See asShopper().
            await asShopper(page);

            const response = await page.goto(productUrl(product.urlKey));

            expect(response?.status(), 'the url rewrite for a saved product should resolve').toBe(200);
            await expect(storefront.body).toHaveClass(/catalog-product-view/);
            await expect(storefront.product.title).toContainText(product.name);
            // The price this spec typed, rather than any price: a rendered
            // price is the price index having run for a product that did not
            // exist a moment ago, and the storefront renders it as $42.00, so
            // the stored value is a substring of what the theme shows.
            await expect(storefront.product.price.first()).toContainText(product.price);
            // Enabled, not merely present: the button renders for an
            // out-of-stock product too, so this is the salability assertion.
            await expect(storefront.product.addToCartButton).toBeEnabled();
        });

        await test.step('the product can be bought', async () => {
            const { product: productPage, cart } = storefront;
            await productPage.addToCart();

            await expect(productPage.addedMessage).toContainText('to your shopping cart');
            // The minicart arrives over a separate customer-data request, so
            // this is also the private-content path for a brand new product.
            await expect(productPage.minicartCounter).toHaveText('1');

            await cart.open();
            await expect(cart.itemNames).toContainText(product.name);
        });

        // Checkout stops here on purpose. guest-checkout.spec.ts already walks
        // shipping, payment and order placement; what this spec adds is that a
        // product created through the admin reaches a quote at all, and
        // repeating the rest would only make a slow suite slower.
    });
});
