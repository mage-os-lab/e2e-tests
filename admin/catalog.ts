import { expect, type Page } from '@playwright/test';
import { adminGrid, adminUrl } from './support';

/**
 * The catalog's admin screens: the product grid, the product form and the
 * category page.
 *
 * As in order-create.ts, functions here act and wait for the page to catch up
 * and assert nothing about the outcome; the specs do, against the locators
 * exposed here.
 */

/**
 * The product grid, as a page: where it is and how to recognise it.
 *
 * Not adminhtml-catalog-product-index: the body class is the full action
 * name, and this controller answers under the catalog route, so the admin
 * screens outside Magento_Backend are not prefixed the way the dashboard and
 * the login page are.
 */
export const productGridPage = {
    bodyClass: /catalog-product-index/,
    route: 'catalog/product/',
    component: 'product_listing',
};

/**
 * How long a first save may take on a fresh store.
 *
 * Empirical, not a guess: across GitHub runners the *first* product save a
 * store ever performs has taken 12s, 17s and over 90s, while every retry
 * afterwards lands in about 15s. A freshly installed store in developer mode
 * pays for the code generation along the save path, and then for the Update
 * on Save indexers -- price, EAV, product categories, catalog search -- which
 * is work this gate wants happening, not work to switch off. A category save
 * pays for the category/product and url rewrite indexers the same way.
 *
 * So the ceiling is high enough that runner variance produces a slow pass
 * instead of a red gate, and retries: 1 covers the rest. If this ever fails
 * on the retry too, the save path itself has regressed -- which is precisely
 * what the gate exists to report.
 */
export const firstSaveTimeout = 240_000;

const productSelectors = {
    bodyClass: /catalog-product-new/,
    savedBodyClass: /catalog-product-edit/,
    addProduct: '#add_new_product',
    name: '.admin__field[data-index=name] input',
    sku: '.admin__field[data-index=sku] input',
    price: '.admin__field[data-index=price] input',
    quantity: '.admin__field[data-index=qty] input',
    stockStatus: '[data-index="product-details"] select[name="product[quantity_and_stock_status][is_in_stock]"]',
    // Collapsed on load, and its fields are not in the DOM until it is opened:
    // the collapsible renders its content lazily, so url_key cannot be filled
    // without clicking this first.
    seoSection: 'div[data-index="search-engine-optimization"]',
    urlKey: 'input[name="product[url_key]"]',
    save: '#save-button',
    saved: 'div[data-ui-id="messages-message-success"]',
    // Either outcome of a save, so the spec can wait for whichever the store
    // produces rather than only for the one it hopes for.
    anyMessage: 'div[data-ui-id="messages-message-success"], div[data-ui-id="messages-message-error"]',
};

export type NewProduct = { name: string; sku: string; price: string; quantity: string; urlKey: string };

/** The product form, new or saved. */
export function productForm(page: Page) {
    const s = productSelectors;

    return {
        bodyClass: s.bodyClass,
        savedBodyClass: s.savedBodyClass,
        name: page.locator(s.name),
        sku: page.locator(s.sku),
        price: page.locator(s.price),
        urlKey: page.locator(s.urlKey),
        savedMessage: page.locator(s.saved),

        /**
         * Opens a new product form through the grid's Add Product button
         * rather than straight to a URL: catalog/product/new on its own is a
         * 404, because the controller forwards to noroute without an
         * attribute set, and the id of the default set is not something a
         * spec should hardcode.
         */
        async openNew(): Promise<void> {
            await page.goto(adminUrl(productGridPage.route));
            await adminGrid(page, productGridPage.component).ready();
            await page.locator(s.addProduct).click();
        },

        /**
         * Types a simple product into the form, the name first and the sku
         * last.
         *
         * The order is the point. Magento_Catalog/js/components/import-handler
         * mirrors the name into sku, url_key and the meta fields through the
         * masks in catalog/fields_masks, and stops only once the field has
         * been edited by hand. The name field is configured with valueUpdate:
         * 'keyup', which Playwright's fill() does not emit, so the import runs
         * on the name's change event -- which fires when focus leaves it,
         * i.e. while the sku is being filled.
         *
         * Fill the sku straight after the name and the two interleave: the
         * store ends up with a sku of "<name><sku>". That passed every
         * assertion in create-product.spec.ts for an afternoon, because the
         * grid's sku filter is a LIKE and a contains assertion is satisfied
         * by a superstring. Hence the blur, the sku last, and the spec's
         * toHaveValue on it.
         *
         * The stock status is set rather than assumed: the default is In
         * Stock, but a product that cannot be bought is the one failure the
         * spec must not mistake for a broken storefront.
         */
        async fill(product: NewProduct): Promise<void> {
            await page.locator(s.name).fill(product.name);
            await page.locator(s.name).blur();

            await page.locator(s.price).fill(product.price);
            await page.locator(s.quantity).fill(product.quantity);
            await page.locator(s.stockStatus).selectOption('1');

            await page.locator(s.sku).fill(product.sku);
        },

        /** Opens the SEO section, which renders its fields lazily, and sets the url key. */
        async setUrlKey(urlKey: string): Promise<void> {
            await page.locator(s.seoSection).click();
            await page.locator(s.urlKey).waitFor();
            await page.locator(s.urlKey).fill(urlKey);
        },

        /**
         * Saves and waits for whichever message the store answers with.
         * Waiting for either rather than only the success one is what keeps a
         * ceiling as generous as firstSaveTimeout honest: a save rejected by
         * validation fails in a second with its message on screen, rather
         * than in minutes with "element(s) not found".
         */
        async save(): Promise<void> {
            await page.locator(s.save).click();
            await page.locator(s.anyMessage).first().waitFor({ timeout: firstSaveTimeout });
        },
    };
}

const categorySelectors = {
    // catalog/category/ is the tree page, and it opens on the root category's
    // own edit form -- so the body class on what looks like an index is
    // -edit. The admin names the action, and the action is editing.
    treeBodyClass: /catalog-category-edit/,
    formBodyClass: /catalog-category-add/,
    savedBodyClass: /catalog-category-edit/,
    tree: '.tree-holder',
    treeNode: 'li.jstree-node > a',
    addSubcategory: '#add_subcategory_button',
    name: 'input[name="name"]',
    isActive: 'input[name="is_active"]',
    // Underscores, deliberately not a typo: the product form's equivalent
    // section is data-index="search-engine-optimization" with hyphens. Same
    // label in the UI, different spelling in the DOM, and the two forms are
    // maintained by different modules' ui_component XML.
    seoSection: "div[data-index='search_engine_optimization'] .fieldset-wrapper-title",
    urlKey: "input[name='url_key']",
    productsSection: "div[data-index='assign_products'] .fieldset-wrapper-title",
    // A legacy grid widget, not a UI component listing: its own table id, its
    // own filter row that applies on Enter, and row checkboxes with no name
    // attribute -- the value is the product id and the id is id_<product id>.
    // adminGrid() does not apply here and should not be stretched to; this
    // grid is a different thing that happens to look similar.
    productsTable: '#catalog_category_products_table',
    productSkuFilter: 'input[name="sku"]',
    save: '#save',
    // Not div[data-ui-id="messages-message-success"]: the category page
    // renders the plain admin message block.
    saved: '.page-content .message-success',
    anyMessage: '.page-content .message-success, .page-content .message-error',
};

/** The category tree page and the category form it holds. */
export function categoryForm(page: Page) {
    const s = categorySelectors;
    const productsTable = page.locator(s.productsTable);
    const firstProductRow = productsTable.locator('tbody tr').first();

    /** The index of a column of the products grid, by header label; -1 when absent. */
    async function productsColumn(label: string): Promise<number> {
        const headers = (await productsTable.locator('thead th').allInnerTexts()).map((h) => h.trim());
        return headers.indexOf(label);
    }

    return {
        treeBodyClass: s.treeBodyClass,
        formBodyClass: s.formBodyClass,
        savedBodyClass: s.savedBodyClass,
        tree: page.locator(s.tree),
        treeNodes: page.locator(s.treeNode),
        name: page.locator(s.name),
        isActive: page.locator(s.isActive),
        urlKey: page.locator(s.urlKey),
        savedMessage: page.locator(s.saved),

        products: {
            table: productsTable,
            firstRow: firstProductRow,
            firstRowCheckbox: firstProductRow.locator('input[type="checkbox"]'),
            column: productsColumn,

            /** Opens Products in Category, which renders the legacy grid. */
            async open(): Promise<void> {
                await page.locator(s.productsSection).click();
                await productsTable.waitFor();
            },

            /**
             * Filters the grid by sku and waits until every row it shows
             * matches.
             *
             * A legacy grid reloads over AJAX with no response that can
             * reliably be awaited, so the filtered state is polled for.
             * Polling the row count is not enough, and getting that wrong is
             * what this comment is for: the unfiltered grid already has rows,
             * so "more than zero rows" is satisfied by the table that was on
             * screen before Enter was pressed. The first version of the
             * category spec read a name off that stale table, then checked a
             * box in the table that replaced it, and asserted on the
             * storefront that the wrong product was listed. So this polls for
             * something only the filtered grid can satisfy.
             */
            async filterBySku(fragment: string): Promise<void> {
                const filter = productsTable.locator(s.productSkuFilter);
                await filter.fill(fragment);
                await filter.press('Enter');

                const skuColumn = await productsColumn('SKU');
                await expect
                    .poll(
                        async () => {
                            const skus = await productsTable
                                .locator(`tbody tr td:nth-child(${skuColumn + 1})`)
                                .allInnerTexts();
                            return skus.length > 0 && skus.every((sku) => sku.includes(fragment));
                        },
                        { message: `the products grid should settle on skus containing ${fragment}; seed the catalog first` },
                    )
                    .toBe(true);
            },

            /** A cell of the first row, by column index. */
            firstRowCellAt(index: number) {
                return firstProductRow.locator('td').nth(index);
            },

            /** The text of a cell of the first row, by column index. */
            async firstRowCell(index: number): Promise<string> {
                return (await firstProductRow.locator('td').nth(index).innerText()).trim();
            },

            async checkFirstRow(): Promise<void> {
                await firstProductRow.locator('input[type="checkbox"]').check();
            },
        },

        /**
         * The tree page with no id in the URL, which opens on the store's root
         * category, so Add Subcategory makes a child of it. That is the level
         * the storefront navigation renders.
         */
        async openTree(): Promise<void> {
            await page.goto(adminUrl('catalog/category/'));
        },

        async addSubcategory(): Promise<void> {
            await page.locator(s.addSubcategory).click();
        },

        async fillName(name: string): Promise<void> {
            await page.locator(s.name).fill(name);
        },

        /**
         * Opens the SEO section and sets the url key. Collapsed on load and
         * rendered lazily, like every other collapsible in the admin: the url
         * key input is not in the DOM until the section is opened.
         */
        async setUrlKey(urlKey: string): Promise<void> {
            await page.locator(s.seoSection).click();
            await page.locator(s.urlKey).waitFor();
            await page.locator(s.urlKey).fill(urlKey);
        },

        /** Saves and waits for either message, with firstSaveTimeout as the ceiling. */
        async save(): Promise<void> {
            await page.locator(s.save).click();
            await page.locator(s.anyMessage).first().waitFor({ timeout: firstSaveTimeout });
        },
    };
}
