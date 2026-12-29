import { expect, type Page } from '@playwright/test';
import { luma } from './luma';

/**
 * A category page's controls: the listing, its toolbar and layered
 * navigation.
 *
 * Like shop.ts, these act and wait and leave the outcome to the spec. The
 * reads -- a total, a list of names, a list of prices -- return what the page
 * rendered and do not judge it.
 */
export function category(page: Page) {
    const listing = page.locator(luma.productList);
    const toolbarAmount = page.locator(luma.searchResultsCount).first();

    return {
        /** The toolbar's "10 Items" / "Items 1-5 of 10", the upper copy. */
        toolbarAmount,
        sorter: page.locator(luma.sorterOptions),
        appliedFilterLabels: page.locator(luma.filterCurrentLabel),

        /**
         * A layered navigation filter, found by its title: the title is the
         * only thing that names a filter.
         */
        filter(name: string) {
            const option = page.locator(luma.filterOption).filter({
                has: page.locator(luma.filterOptionTitle, { hasText: new RegExp(`^\\s*${name}\\s*$`) }),
            });

            return {
                option,
                title: option.locator(luma.filterOptionTitle),
                links: option.locator(luma.filterOptionLink),

                /**
                 * Opens the filter if it is shut.
                 *
                 * The filter list is an accordion, and whether a filter starts
                 * open is the theme's choice. So this waits for
                 * mage/collapsible to take the title over -- it stamps
                 * aria-expanded on it -- and opens it only if it is shut.
                 * Reading visibility before that is a race: the widget can
                 * close a filter after it was seen open.
                 */
                async expand(): Promise<void> {
                    const title = option.locator(luma.filterOptionTitle);
                    await expect(title, 'the filter accordion should initialise').toHaveAttribute(
                        'aria-expanded',
                        /true|false/,
                    );
                    if ((await title.getAttribute('aria-expanded')) !== 'true') {
                        await title.click();
                    }
                    await option.locator(luma.filterOptionLink).first().waitFor();
                },

                /** The count Luma prints after each value, in order. */
                async counts(): Promise<number[]> {
                    const texts = await option.locator(luma.filterOptionLink).locator(luma.filterOptionCount).allInnerTexts();
                    return texts.map((text) => Number.parseInt(text, 10));
                },
            };
        },

        async removeFirstAppliedFilter(): Promise<void> {
            await page.locator(luma.filterCurrentRemove).first().click();
        },

        /**
         * How many products the listing says it has, from the toolbar: the
         * "10" in "10 Items", or in "Items 1-5 of 10".
         *
         * The toolbar renders above and below the listing, so the first is
         * read. Waited for, because after a filter or a page change the
         * listing is a new navigation and the old count is on screen until it
         * lands.
         */
        async listedTotal(): Promise<number> {
            const numbers = toolbarAmount.locator(luma.toolbarNumber);
            await numbers.first().waitFor();

            return Number.parseInt((await numbers.last().innerText()).trim(), 10);
        },

        /** The names of the products on the current page of the listing, in order. */
        async listedNames(): Promise<string[]> {
            const links = listing.locator(luma.productItemLink);
            await links.first().waitFor();

            return (await links.allInnerTexts()).map((name) => name.trim());
        },

        /**
         * The price each listed product renders, as a number: every price box
         * carries the amount in data-price-amount, which spares parsing
         * currency.
         */
        async listedPrices(): Promise<number[]> {
            return listing
                .locator(luma.productItemPriceAmount)
                .evaluateAll((nodes) => nodes.map((node) => Number(node.getAttribute('data-price-amount'))));
        },

        /**
         * Waits until both toolbars are driven by productListToolbarForm.
         *
         * The view-mode link, the limiter and the sort direction do nothing on
         * their own: the link is href="#", the selects are bare. The widget
         * that turns a change into a navigation arrives through
         * data-mage-init after requirejs has loaded it. Measured in CI: a
         * limiter changed 200ms after the list view loaded was ignored
         * outright -- no request, no error, the url unchanged -- which reads
         * as a broken toolbar when it is a test racing the page. A shopper is
         * never that fast.
         *
         * Every toolbar action below calls this first.
         */
        async toolbarReady(): Promise<void> {
            await page.waitForFunction(
                () => {
                    const amd = (
                        window as unknown as { require?: { defined?: (id: string) => boolean; (id: string): unknown } }
                    ).require;
                    if (!amd?.defined?.('jquery')) return false;
                    const $ = amd('jquery') as (el: Element) => { data: (key: string) => unknown };
                    const toolbars = Array.from(document.querySelectorAll('.toolbar.toolbar-products'));
                    return (
                        toolbars.length > 0 &&
                        toolbars.every((el) =>
                            Boolean($(el).data('mage-productListToolbarForm') ?? $(el).data('mageProductListToolbarForm')),
                        )
                    );
                },
                undefined,
                { timeout: 20_000 },
            );
        },

        /** Reloads the listing with up to `limit` products on one page, by url. */
        async showUpTo(limit: number): Promise<void> {
            const url = new URL(page.url());
            url.searchParams.set('product_list_limit', String(limit));
            await page.goto(url.toString());
        },

        async reverseSortDirection(): Promise<void> {
            await this.toolbarReady();
            await page.locator(luma.sorterDirection).click();
        },

        async switchToListMode(): Promise<void> {
            await this.toolbarReady();
            await page.locator(luma.modeList).click();
        },

        async setPageSize(size: number): Promise<void> {
            await this.toolbarReady();
            await page.locator(luma.limiter).selectOption(String(size));
        },

        async nextPage(): Promise<void> {
            await page.locator(luma.pagerNext).click();
        },
    };
}
