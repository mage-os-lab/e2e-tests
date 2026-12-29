import { type Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { category } from './category';
import { categoryUrlSuffix, productUrlSuffix } from './luma';
import { shop } from './shop';

/**
 * The category page, which every other storefront spec walks through and none
 * of them looks at.
 *
 * Guest checkout clicks a category on its way to a product, and that is all a
 * category page is to it: something with a product link on it. But the page
 * is also where most of a store's catalog queries happen. Its filters are
 * OpenSearch aggregations, its sort order is an OpenSearch sort, its toolbar
 * is a JS widget that rewrites the url, and every one of its urls is a
 * rewrite. A release can break any of those and still let a shopper click
 * the first product, which is the only thing this suite asked of it until
 * now.
 *
 * What the fixture profile gives a category (see fixtures/mageos-e2e.xml): two
 * categories splitting 20 simple products and one configurable, anchor,
 * sorted by name -- and, set by CategoriesFixture, sortable by name *only*,
 * so a price sort is not on offer and this spec sorts by name. Prices come
 * from PriceProvider, which seeds by product index and returns 1, 5, 9.99 or
 * something up to 1000, so the price filter has more than one range to
 * offer.
 *
 * As everywhere in this suite, nothing is compared against a number or a name
 * written here. Counts are compared against the counts the store printed,
 * orders against the order the store gave the other way round.
 */

/** Opens the first category in the main navigation, the way a shopper would. */
async function openFirstCategory(page: Page): Promise<void> {
    const { body, catalog } = shop(page);
    await catalog.openHome();

    await expect(
        catalog.navCategories.first(),
        'the fixture categories should appear in the main navigation',
    ).toBeVisible();
    await catalog.openFirstCategory();

    await expect(body).toHaveClass(/catalog-category-view/);
}

test.describe('Category browsing', () => {
    test('narrows a category with the price filter and widens it again', { tag: ['@catalog', '@layered-navigation'] }, async ({ page }) => {
        const { body } = shop(page);
        const listing = category(page);
        let unfiltered = 0;
        let expected = 0;
        let from = 0;
        let to = Number.POSITIVE_INFINITY;

        await test.step('the category offers a price filter that splits it', async () => {
            await openFirstCategory(page);
            unfiltered = await listing.listedTotal();

            const price = listing.filter('Price');
            await expect(
                price.option,
                'layered navigation should offer a Price filter for a category of differently priced products',
            ).toHaveCount(1);
            await price.expand();

            // The first range that leaves something out. A range holding the
            // whole category would pass every assertion below by filtering
            // nothing at all.
            const counts = await price.counts();
            const index = counts.findIndex((count) => count > 0 && count < unfiltered);
            expect(
                index,
                `one price range should hold some but not all of the ${unfiltered} products (counts: ${counts.join(', ')})`,
            ).toBeGreaterThanOrEqual(0);

            const link = price.links.nth(index);
            expected = counts[index];

            // The range is in the link, as price=from-to, with the upper bound
            // left empty on the last range. Read from the href rather than
            // from the label, which is formatted money.
            const range = new URL((await link.getAttribute('href')) ?? '', page.url()).searchParams.get('price') ?? '';
            const [low, high] = range.split('-');
            from = Number.parseFloat(low);
            to = high ? Number.parseFloat(high) : Number.POSITIVE_INFINITY;
            expect(Number.isNaN(from), `the filter link should carry a price range, not "${range}"`).toBe(false);

            await link.click();
        });

        await test.step('the listing holds exactly what the filter promised', async () => {
            await expect(page).toHaveURL(/[?&]price=/);
            await expect(body).toHaveClass(/catalog-category-view/);

            // The count printed beside the link came from one aggregation and
            // the listing from another query. Agreeing is the assertion.
            expect(await listing.listedTotal(), 'the listing should hold as many products as the filter said').toBe(
                expected,
            );
            await expect(listing.appliedFilterLabels, 'the applied filter should be listed as applied').toHaveText([
                /Price/,
            ]);

            // Magento's ranges include their lower bound and exclude their
            // upper one -- "$0.00 - $99.99" is price=0-100.
            const amounts = await listing.listedPrices();
            expect(amounts.length, 'the filtered listing should render prices').toBeGreaterThan(0);
            for (const amount of amounts) {
                expect(amount, `every listed price should be in [${from}, ${to})`).toBeGreaterThanOrEqual(from);
                expect(amount, `every listed price should be in [${from}, ${to})`).toBeLessThan(to);
            }
        });

        await test.step('removing the filter brings the whole category back', async () => {
            await listing.removeFirstAppliedFilter();

            await expect(page).not.toHaveURL(/[?&]price=/);
            await expect(listing.appliedFilterLabels).toHaveCount(0);
            expect(await listing.listedTotal(), 'the unfiltered category should list what it did before').toBe(unfiltered);
        });
    });

    test('sorts a category by name both ways', { tag: ['@catalog', '@sorting'] }, async ({ page }) => {
        const listing = category(page);
        let ascending: string[] = [];

        await test.step('the category lists its products in ascending name order', async () => {
            await openFirstCategory(page);

            // Every product on one page. A sort is only checkable over the
            // whole set: page one ascending and page one descending are not
            // each other's reverse when there is a page two.
            const total = await listing.listedTotal();
            await listing.showUpTo(36);
            expect(total, 'the category should fit on one page of 36').toBeLessThanOrEqual(36);

            await expect(listing.sorter, 'the category should be sorted by name').toHaveValue('name');
            ascending = await listing.listedNames();
            expect(ascending, 'the whole category should be listed on one page').toHaveLength(total);
            expect(new Set(ascending).size, 'a sort needs distinct names to be checkable').toBe(ascending.length);

            // Case-insensitive, as a catalog sort is: "Configurable Product 1"
            // sorts among the lower-case "product_dynamic_*" by its letters,
            // not ahead of all of them by its capital.
            const sorted = [...ascending].sort((a, b) => {
                const left = a.toLowerCase();
                const right = b.toLowerCase();
                return left < right ? -1 : left > right ? 1 : 0;
            });
            expect(ascending, 'the listing should be in ascending name order').toEqual(sorted);
        });

        await test.step('the direction switch reverses it', async () => {
            await listing.reverseSortDirection();

            await expect(page).toHaveURL(/[?&]product_list_dir=desc/);
            await expect
                .poll(() => listing.listedNames(), { message: 'descending should be ascending reversed' })
                .toEqual([...ascending].reverse());
        });
    });

    test('pages through a category without repeating a product', { tag: ['@catalog', '@pagination'] }, async ({ page }) => {
        const listing = category(page);
        const pageSize = 5;
        let total = 0;
        let firstPage: string[] = [];

        await test.step(`the list view shows ${pageSize} products a page`, async () => {
            await openFirstCategory(page);
            total = await listing.listedTotal();
            expect(total, `the category needs more than ${pageSize} products to have a second page`).toBeGreaterThan(pageSize);

            // Through the toolbar's own controls rather than by writing the
            // query string: they are a JS widget (productListToolbarForm)
            // that builds the url, and a release that breaks it leaves a
            // category stuck on its first view with no error anywhere.
            await listing.switchToListMode();
            await expect(page).toHaveURL(/[?&]product_list_mode=list/);

            // 5 is the smallest of the list view's stock page sizes
            // (catalog/frontend/list_per_page_values).
            await listing.setPageSize(pageSize);
            await expect(page).toHaveURL(new RegExp(`[?&]product_list_limit=${pageSize}`));

            firstPage = await listing.listedNames();
            expect(firstPage, `page one should hold ${pageSize} products`).toHaveLength(pageSize);
        });

        await test.step('page two holds the next products, none of them from page one', async () => {
            await listing.nextPage();
            await expect(page).toHaveURL(/[?&]p=2/);

            // The toolbar's own account of which slice this is.
            await expect(listing.toolbarAmount).toContainText(
                `Items ${pageSize + 1}-${Math.min(2 * pageSize, total)} of ${total}`,
            );

            // The failure this is here for: a full-page cache that keys a
            // category on its path and not its query serves page one again,
            // which renders perfectly and repeats every product.
            const secondPage = await listing.listedNames();
            expect(secondPage, 'page two should hold the rest of the next slice').toHaveLength(
                Math.min(pageSize, total - pageSize),
            );
            expect(
                secondPage.filter((name) => firstPage.includes(name)),
                'no product should be on both pages',
            ).toEqual([]);
        });
    });

    test('serves categories and products at their search-friendly urls', { tag: ['@catalog', '@url-rewrites'] }, async ({ page }) => {
        const { body, pageTitle, catalog } = shop(page);
        // The rewrites a release has to carry over. Without them Magento
        // still links to catalog/category/view/id/N and the store works --
        // for the links it renders itself. Every bookmark, search result and
        // ad pointing at the old urls 404s. So this asserts the shape of the
        // links, and then that the links resolve without a redirect.
        let productHref = '';
        let productName = '';

        await test.step('the navigation links a category by its url key', async () => {
            await catalog.openHome();

            const first = catalog.navCategories.first();
            await expect(first).toBeVisible();
            const name = (await first.innerText()).trim();
            const href = (await first.getAttribute('href')) ?? '';

            expect(href, 'the category link should not be the raw controller route').not.toMatch(/catalog\/category\/view/);
            expect(href, `the category link should end in ${categoryUrlSuffix}`).toMatch(
                new RegExp(`\\${categoryUrlSuffix}$`),
            );

            const response = await page.goto(href);
            expect(response?.status(), `${href} should be served`).toBe(200);
            expect(response?.request().redirectedFrom()?.url(), `${href} should not redirect`).toBeUndefined();
            await expect(body).toHaveClass(/catalog-category-view/);
            await expect(pageTitle).toHaveText(name);

            const link = catalog.listedProductLinks.first();
            await expect(link).toBeVisible();
            productName = (await link.innerText()).trim();
            productHref = (await link.getAttribute('href')) ?? '';
        });

        await test.step('the listing links a product by its url key', async () => {
            expect(productHref, 'the product link should not be the raw controller route').not.toMatch(
                /catalog\/product\/view/,
            );
            expect(productHref, `the product link should end in ${productUrlSuffix}`).toMatch(
                new RegExp(`\\${productUrlSuffix}$`),
            );

            const response = await page.goto(productHref);
            expect(response?.status(), `${productHref} should be served`).toBe(200);
            expect(response?.request().redirectedFrom()?.url(), `${productHref} should not redirect`).toBeUndefined();
            await expect(body).toHaveClass(/catalog-product-view/);
            await expect(pageTitle, 'the url should lead to the product it was the link of').toHaveText(productName);
        });
    });
});
