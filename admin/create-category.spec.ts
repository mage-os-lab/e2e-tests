import { expect, test } from '../fixtures';
import { newCategory } from '../data';
import { categoryUrl } from '../storefront/luma';
import { shop } from '../storefront/shop';
import { categoryForm } from './catalog';
import { adminPage } from './support';

/**
 * A category is the other half of the catalog write path, and almost none of
 * it is shared with the product form.
 *
 * The product form is a UI component form posting to a UI component data
 * provider. The category page is a jstree sidebar driving a form whose product
 * assignment is still a legacy grid widget, saving through a controller that
 * writes the category tree, generates url rewrites for every store view and
 * invalidates the catalog_category_product index. The storefront then has to
 * resolve the new url, render a listing from that index and show the category
 * in a navigation block that was cached before it existed.
 *
 * So this spec creates a subcategory of the root, assigns it a product, and
 * then asks the storefront for a page that did not exist a moment ago and for
 * a menu entry that was cached without it.
 */

test.describe('Creating a category in the admin', () => {
    // As with the product spec: a category save on a cold store pays for code
    // generation and then for the category/product and url rewrite indexers.
    test.setTimeout(300_000);

    test('@admin creates a category and the storefront lists it', async ({ page }) => {
        const { body, pageTitle } = adminPage(page);
        const form = categoryForm(page);
        const category = newCategory();

        await test.step('the admin offers a new subcategory form', async () => {
            await form.openTree();

            await expect(body).toHaveClass(form.treeBodyClass);
            // The tree is rendered by jstree from a JSON payload, so a visible
            // node is already a statement that the sidebar bootstrapped.
            await expect(form.tree).toBeVisible();
            await expect(form.treeNodes.first()).toBeVisible();

            // The page opens on the store's root category, so this makes a
            // child of it: the level the storefront navigation renders, which
            // is what makes the menu assertion at the end possible.
            await form.addSubcategory();

            await expect(body).toHaveClass(form.formBodyClass);
            await expect(page).toHaveURL(/catalog\/category\/add\/store\/\d+\/parent\/\d+/);
            await expect(form.name).toBeVisible();
            // Asserted rather than set. The default is enabled, and a
            // disabled category answers 404 on the storefront -- so if this
            // default ever changes, the failure should be this line and not a
            // mystifying 404 three steps later.
            await expect(form.isActive).toBeChecked();
        });

        await test.step('the form accepts a name and a url key', async () => {
            await form.fillName(category.name);
            await expect(form.name).toHaveValue(category.name);

            await form.setUrlKey(category.urlKey);
            await expect(form.urlKey).toHaveValue(category.urlKey);
        });

        let assignedProduct = '';

        await test.step('a product is assigned to the category', async () => {
            const { products } = form;
            await products.open();
            await expect(products.table).toBeVisible();

            const nameColumn = await products.column('Name');
            const skuColumn = await products.column('SKU');
            expect(nameColumn, 'the products grid should have a Name column').toBeGreaterThan(-1);
            expect(skuColumn, 'the products grid should have a SKU column').toBeGreaterThan(-1);

            // Filtered to the fixture's simple products rather than taking
            // whatever sorts first. The fixture also generates a configurable
            // and its variations, and a variation is Not Visible Individually
            // -- it would save here and then be absent from the storefront
            // listing, which would read as a broken category page.
            // filterBySku() says why it waits the way it does.
            await products.filterBySku('product_dynamic');

            assignedProduct = await products.firstRowCell(nameColumn);
            expect(assignedProduct, 'the grid row should carry a product name').not.toBe('');

            await products.checkFirstRow();
            await expect(products.firstRowCheckbox).toBeChecked();
            // The row that is checked is still the row that was read. If the
            // grid re-rendered between the two, this is where that shows up
            // rather than in a storefront assertion three steps later.
            await expect(products.firstRowCellAt(nameColumn)).toHaveText(assignedProduct);
        });

        await test.step('saving the category reports success', async () => {
            // Waits for either message, with the same generous ceiling and the
            // same reasoning as the product spec: a validation error should
            // fail this in a second with its text on screen, and a slow first
            // save on a cold runner should pass slowly rather than go red.
            await form.save();
            await expect(form.savedMessage).toContainText('You saved the category.');

            // A persisted entity with an id, not the add form re-rendered
            // with the values still in it.
            await expect(body).toHaveClass(form.savedBodyClass);
            await expect(page).toHaveURL(/catalog\/category\/edit\/id\/\d+/);
            await expect(pageTitle).toContainText(category.name);
            // Read back off the saved form: what the store holds, not what
            // the spec typed into a field.
            await expect(form.name).toHaveValue(category.name);
        });

        const storefront = shop(page);

        await test.step('the storefront serves the category it has never seen', async () => {
            // Straight to the url key. A url rewrite that was not generated
            // for the new category is a 404 here, and that is the failure
            // worth reporting rather than hiding behind navigation clicks.
            const response = await page.goto(categoryUrl(category.urlKey));

            expect(response?.status(), 'the url rewrite for a saved category should resolve').toBe(200);
            await expect(storefront.body).toHaveClass(/catalog-category-view/);
            await expect(storefront.pageTitle).toContainText(category.name);

            // The listing renders from catalog_category_product, which the
            // save had to invalidate and reindex. An empty category page
            // returns 200 and looks fine, so this is the assertion that the
            // index actually ran.
            // Exactly one product, and it is the one that was assigned. A
            // count assertion as well as an identity one, because a category
            // that lists the whole catalog is also broken -- and that is what
            // a misconfigured anchor or display mode looks like.
            await expect(storefront.catalog.listedProductLinks).toHaveCount(1);
            await expect(storefront.catalog.listedProductLinks).toHaveText(assignedProduct);
        });

        await test.step('the navigation includes the category', async () => {
            // The top menu is a cached block, and it was cached before this
            // category existed. Saving a category has to invalidate it, which
            // is a seam nothing else in this suite touches: a stale menu is a
            // merchant-visible bug that no amount of product testing finds.
            await expect(storefront.catalog.navCategories.filter({ hasText: category.name })).toHaveCount(1);
        });
    });
});
