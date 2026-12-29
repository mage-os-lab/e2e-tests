import { expect, test } from '../fixtures';
import { shop } from './shop';

/**
 * Full-text search: the one service this gate installs and never questioned.
 *
 * The workflow stands OpenSearch up, probes its version and prints it in the
 * run summary -- and until this spec, no test ever sent it a query. A release
 * that shipped a client which could not speak to the engine, an unbuilt
 * catalogsearch_fulltext index, or a changed result template passed every
 * other test here.
 *
 * It searches for a sku it reads off a product page rather than one written
 * in this file. That costs two navigations and buys two things: the spec
 * cannot go stale when the fixture profile changes its naming, and the
 * assertion becomes one about this release rather than this catalogue --
 * "the catalogue has this product, so search can find it".
 *
 * It asserts the *first* result rather than the only one. A sku with a space
 * in it tokenises into an OR query: measured on a seeded store, the sku
 * "Configurable Product 1" returns 41 results while "product_dynamic_5"
 * returns exactly 1. What holds for both is that the exact match ranks first,
 * so that is what gets checked -- which also means relevance ordering is
 * covered, and no assertion here depends on which product the catalogue
 * happens to list first.
 *
 * The no-results test is not decoration. A search that ignored its query and
 * listed the whole catalogue would satisfy every assertion in the first test.
 * It is the control that gives the first one its meaning.
 */

// A term no catalogue should match: one token, no separators, no word a
// product could carry. The query is tokenised and matched as an OR, so a
// hyphenated phrase is not an absent term -- "zzz-mageos-no-such-product-zzz"
// splits and matches the whole catalogue on "product" alone, which this spec
// found the first time it ran. Fixed rather than random, because a gate that
// reports a different failure every run is one nobody can triage.
const absentTerm = 'zzzqxvnomatch';

test.describe('Storefront search', () => {
    test('finds a product by the sku the catalogue gave it', { tag: ['@catalog', '@search'] }, async ({ page }) => {
        const { body, pageTitle, catalog, product, search } = shop(page);
        let sku = '';
        let productName = '';

        await test.step('the catalogue offers a product to look for', async () => {
            await catalog.openHome();
            await expect(
                catalog.navCategories.first(),
                'the fixture categories should appear in the main navigation',
            ).toBeVisible();
            await catalog.openFirstCategory();
            await expect(body).toHaveClass(/catalog-category-view/);

            const firstProduct = catalog.listedProductLinks.first();
            await expect(firstProduct, 'the category should list at least one product').toBeVisible();
            productName = ((await firstProduct.textContent()) ?? '').trim();
            await firstProduct.click();

            await expect(product.sku, 'a product page should render its sku').toBeVisible();
            sku = ((await product.sku.textContent()) ?? '').trim();
            expect(sku, 'the sku should not be empty').not.toBe('');
        });

        await test.step('the search form takes that sku', async () => {
            // Through the form rather than by building the url: the form is
            // part of what a storefront has to render, and a release that
            // breaks its route should fail here rather than silently never be
            // tested. search.submit() says why it presses Enter.
            await catalog.openHome();

            await expect(search.input, 'Luma should render its quick-search field').toBeVisible();
            await search.submit(sku);

            await expect(page).toHaveURL(/catalogsearch\/result/);
            await expect(body).toHaveClass(/catalogsearch-result-index/);
            await expect(pageTitle, 'the results page should name what was searched for').toContainText(sku);
        });

        await test.step('the product is the first result', async () => {
            await expect(
                search.results,
                'searching a sku the catalogue just showed should return at least one result',
            ).not.toHaveCount(0);

            await expect(
                search.resultsCount.first(),
                'the toolbar should report how many results there were',
            ).not.toBeEmpty();

            const top = catalog.listedProductLinks.first();
            await expect(top, 'the exact match should rank first').toHaveText(productName);

            await top.click();
            await expect(
                product.sku,
                'the result should lead back to the product whose sku was searched',
            ).toHaveText(sku);
        });
    });

    test('returns no results for a term the catalogue does not contain', { tag: ['@catalog', '@search'] }, async ({ page }) => {
        const { body, search } = shop(page);

        await search.openResultsFor(absentTerm);

        // Still the search controller, not an error page or a redirect to the
        // homepage: an empty result is a normal answer and has to look like
        // one.
        await expect(body).toHaveClass(/catalogsearch-result-index/);
        await expect(
            search.noResults,
            'an unmatched term should be reported, not answered with products',
        ).toContainText('Your search returned no results.');

        // The list block is not rendered at all on this page, so this counts
        // zero rather than finding an empty wrapper.
        await expect(search.results, 'nothing should be listed for a term nothing matches').toHaveCount(0);
    });
});
