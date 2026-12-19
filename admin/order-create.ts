import { expect, type Locator, type Page, type Request } from '@playwright/test';
import { type Address, type Person, shopperAddress } from '../data';
import { parseMoney } from '../storefront/support';
import { adminSelectors, adminUrl } from './support';

/**
 * The admin's create-order form, the saved order it leads to, and the three
 * documents made from that order: invoice, shipment, credit memo.
 *
 * Functions here perform an interaction and wait until the page has caught up
 * with it. They assert nothing about the outcome; admin/create-order.spec.ts
 * does, against the locators exposed here.
 */

const orderForm = {
    // sales-order_create-index, with the underscore: the body class is the
    // full action name, and the route is sales/order_create.
    startBodyClass: /sales-order_create-index/,
    viewBodyClass: /sales-order-view/,
    createNewCustomer: '#order-customer-selector .actions button.primary',
    email: '#email',
    group: '#group_id',
    addProducts: '#order-items button',
    searchGrid: '#sales_order_create_search_grid',
    searchGridRows: '#sales_order_create_search_grid_table > tbody tr',
    skuFilter: '#sales_order_create_search_grid_filter_sku',
    // Relative to a search grid row.
    rowSelect: 'td.col-select input[type="checkbox"]',
    rowQty: 'td.col-qty input[name="qty"]',
    addSelected: '#order-search .admin__page-section-title .actions button.action-add',
    itemsGrid: '#order-items_grid',
    billing: {
        country: '#order-billing_address_country_id',
        firstName: '#order-billing_address_firstname',
        lastName: '#order-billing_address_lastname',
        street: '#order-billing_address_street0',
        city: '#order-billing_address_city',
        regionSelect: '#order-billing_address_region_id',
        regionInput: '#order-billing_address_region',
        postcode: '#order-billing_address_postcode',
        telephone: '#order-billing_address_telephone',
    },
    getShippingRates: '#order-shipping_method a.action-default',
    flatRate: '#s_method_flatrate_flatrate',
    shippingSection: '#order-shipping_method',
    paymentSection: '#order-billing_method',
    // Expands the payment block when it has collapsed to a summary line.
    paymentSummaryLink: '#order-billing_method_summary > a',
    checkMoneyOrder: '#p_method_checkmo',
    totals: '#order-totals',
    // Relative to `totals`, and by label rather than by row position: a
    // store with tax or a discount renders extra rows between these two.
    subtotalRow: 'tr.row-totals:has-text("Subtotal") .price',
    grandTotalRow: 'tr.row-totals:has-text("Grand Total") .price',
    submit: '#submit_order_top_button',
    saved: '.message-success',
    orderStatus: '#order_status',
    // The saved order's own items table, which is a different block from the
    // form's: Order\View\Items renders .edit-order-table, with the sku in
    // its own element and the quantity as a breakdown ("Ordered 2").
    orderedItemRows: '.edit-order-table tbody tr',
    // Relative to an ordered item row. Scoped to the row because the column
    // classes are on the header cells too: an unscoped .col-ordered-qty
    // matches the "Qty" heading first, and a failure then quotes the heading.
    orderedQty: '.col-ordered-qty',
    // Order\View::_construct adds these two by id, each behind its own
    // guard: order_invoice only while canInvoice(), order_ship only while
    // canShip(). So their absence is an assertion of its own.
    invoiceButton: '#order_invoice',
    shipButton: '#order_ship',
    // order_creditmemo is added while canCreditmemo(), i.e. while the order
    // has been paid for more than it has been refunded. Its onclick is a
    // plain setLocation here: Order\View wraps it in confirmSetLocation only
    // when the payment method isGateway(), and Check / Money order is not
    // one, so this click navigates rather than opening a dialog.
    creditMemoButton: '#order_creditmemo',
    // The invoice page and the shipment page submit through the same widget.
    // Invoice\Create\Items and Shipping's Create\Items both add a
    // Backend\Widget\Button with class "save submit-button primary" and no
    // id, so the label is the only thing that tells them apart -- which is
    // why submitDocument filters on it rather than trusting the page it
    // thinks it is on.
    submitDocument: 'button.submit-button',
    emailCopy: '#send_email',
    // The saved order and the three document pages render their totals
    // through Magento_Sales::order/totals.phtml, which is not the markup the
    // create form above uses -- order/create/totals.phtml renders
    // tr.row-totals -- so there are two sets of totals selectors.
    //
    // Addressed by label for a second reason as well. totals.phtml names each
    // row tr.col-<code> from the key of the totals array, and those keys are
    // positional, not the totals' own codes. Measured: the invoice's rows are
    // col-0 (Grand Total), col-0 (Subtotal), col-1 (Shipping), and the saved
    // order's are col-0 (Grand Total), col-1 (Total Paid), col-2 (Total
    // Refunded), col-3 (Total Due). The class says nothing about what the row
    // holds and is not even unique.
    invoiceGrandTotal: '#invoice_totals tr:has-text("Grand Total") .price',
    creditMemoGrandTotal: '.creditmemo-totals tr:has-text("Grand Total") .price',
    viewTotalPaid: 'table.order-subtotal-table tr:has-text("Total Paid") .price',
    viewTotalRefunded: 'table.order-subtotal-table tr:has-text("Total Refunded") .price',
    viewTotalDue: 'table.order-subtotal-table tr:has-text("Total Due") .price',
};

/**
 * ## The one thing that makes the create-order form testable
 *
 * Every interaction on it -- choosing a customer, adding a product, changing
 * the country, asking for shipping rates, picking a payment method -- is a
 * POST to sales/order_create/loadBlock that returns fresh HTML for part of
 * the form. There is no "the page is ready" state, no loading mask that is
 * reliably present, and the next action's target often does not exist until
 * the previous reload lands.
 *
 * Waiting on timeouts does not work, and fails in the worst possible way.
 * Measured while writing the spec: adding a product, reading the items grid
 * 700ms later and asserting on it produced "No ordered items" -- the add had
 * been accepted, the grid had not re-rendered yet. A spec written that way
 * would then select a shipping method for an empty order, get no rates, and
 * fail three steps away from the thing that was actually fine.
 *
 * So this tracks those requests and waits for them to stop.
 *
 * Tracking requests rather than awaiting one named response, because a single
 * action can trigger more than one -- filling the address fires a reload on
 * change, and the click that follows fires another -- and awaiting "the next
 * one" then returns on the wrong reload and reads a half-built form.
 *
 * Tracked by identity, in a set, and never by a count. A count that is reset
 * while a request is in flight is decremented by that request when it lands,
 * and then reads 0 while the next one is still running. That is exactly what
 * flaked the spec: the page load starts a loadBlock/items request, restart()
 * used to zero the count under it, and its completion then cancelled out the
 * new-customer click's loadBlock/data reload. settled() returned with that
 * reload 100ms from landing, "Add Products" was clicked, and the reload's
 * response re-rendered the form over the search grid it had just opened.
 * Measured in run 49350076099 (4.2.0); the same failure as on 4.0.0.
 */
function formReloads(page: Page) {
    const isReload = (request: Request) => /order_create\/(loadBlock|addProducts)/i.test(request.url());
    const inFlight = new Set<Request>();
    let lastFinished = Date.now();

    page.on('request', (request) => {
        if (isReload(request)) inFlight.add(request);
    });
    const finish = (request: Request) => {
        if (inFlight.delete(request)) {
            lastFinished = Date.now();
        }
    };
    page.on('requestfinished', finish);
    page.on('requestfailed', finish);

    return {
        /**
         * Restarts the quiet period, for the first wait after a full page
         * load. Only the clock: a request already in flight is still in
         * flight, and forgetting it is the bug described above.
         */
        restart(): void {
            lastFinished = Date.now();
        },

        /**
         * Resolves once nothing is in flight and nothing new has started for
         * a short quiet period. The quiet period is what catches the second
         * reload an action triggers after the first one finished.
         */
        async settled(quietFor = 1_000): Promise<void> {
            await expect
                .poll(() => inFlight.size === 0 && Date.now() - lastFinished > quietFor, {
                    message: 'the order form should stop reloading itself',
                    timeout: 120_000,
                    intervals: [200],
                })
                .toBe(true);
        },
    };
}

/** What a search grid row says about the product it lists. */
export type ProductRow = { row: Locator; cells: string[]; sku: string; name: string; unitPrice: number };

/**
 * The create-order form. Call it once per test, before the first navigation:
 * it starts watching the form's reloads from that point on.
 */
export function orderCreateForm(page: Page) {
    const reloads = formReloads(page);
    const checkMoneyOrder = page.locator(orderForm.checkMoneyOrder);
    const totals = page.locator(orderForm.totals);

    return {
        body: page.locator('body'),
        bodyClass: orderForm.startBodyClass,
        title: page.locator(adminSelectors.pageTitle),
        email: page.locator(orderForm.email),
        customerGroup: page.locator(orderForm.group),
        searchGrid: page.locator(orderForm.searchGrid),
        searchRows: page.locator(orderForm.searchGridRows),
        itemsGrid: page.locator(orderForm.itemsGrid),
        flatRate: page.locator(orderForm.flatRate),
        shippingSection: page.locator(orderForm.shippingSection),
        paymentSection: page.locator(orderForm.paymentSection),
        checkMoneyOrder,

        async open(): Promise<void> {
            await page.goto(adminUrl('sales/order_create/start/'));
            reloads.restart();
        },

        async startNewCustomer(): Promise<void> {
            await page.locator(orderForm.createNewCustomer).first().click();
            await reloads.settled();
        },

        async openProductSearch(): Promise<void> {
            await page.locator(orderForm.addProducts).filter({ hasText: 'Add Products' }).first().click();
            await reloads.settled();
        },

        /**
         * Narrows the product search grid by sku. The filter is a LIKE, so
         * this narrows rather than selects.
         *
         * Applied with Enter rather than by clicking Search, because the grid
         * re-renders itself while the filter is being typed and the button
         * goes with it: observed in CI as `locator.click` timing out for 20s
         * on a Search button that resolved but was never visible. varienGrid
         * binds keypress on every filter input and calls doFilter() on Enter,
         * which is both what a person does and the one path that does not
         * need the button to survive.
         */
        async searchBySku(sku: string): Promise<void> {
            await page.fill(orderForm.skuFilter, sku);
            await page.locator(orderForm.skuFilter).press('Enter');
            await reloads.settled();
        },

        /**
         * Reads a search grid row rather than assuming a sku. Which fixture
         * product comes first is not a spec's business, and the numbering is
         * not contiguous -- the profile's first simple is product_dynamic_2.
         * Fields it cannot find come back empty, for the caller to assert on.
         */
        async readFixtureProduct(row: Locator): Promise<ProductRow> {
            const cells = (await row.locator('td').allInnerTexts()).map((cell) => cell.trim());

            return {
                row,
                cells,
                sku: cells.find((cell) => /^product_dynamic_\d+$/.test(cell)) ?? '',
                name: cells.find((cell) => /^Simple Product/.test(cell)) ?? '',
                unitPrice: parseMoney(cells.find((cell) => /^\$/.test(cell)) ?? ''),
            };
        },

        async addToOrder(product: ProductRow, quantity: number): Promise<void> {
            // click(), not check(): this is the legacy grid widget, whose
            // selection is wired to the checkbox's click handler. check()
            // sets the property, the handler never runs, and the product is
            // not added -- with no error anywhere.
            await product.row.locator(orderForm.rowSelect).click();
            await product.row.locator(orderForm.rowQty).fill(String(quantity));

            await page.locator(orderForm.addSelected).click();
            await reloads.settled();
        },

        async enterCustomer(customer: Person, address: Address = shopperAddress): Promise<void> {
            await page.fill(orderForm.email, customer.email);

            // The country goes first and on its own: changing it reloads the
            // address block to swap the region field between a select and a
            // free-text input, which discards anything typed before it.
            await page.selectOption(orderForm.billing.country, address.countryId);
            await reloads.settled();

            await page.fill(orderForm.billing.firstName, customer.firstName);
            await page.fill(orderForm.billing.lastName, customer.lastName);
            await page.fill(orderForm.billing.street, address.street);
            await page.fill(orderForm.billing.city, address.city);

            const regionSelect = page.locator(orderForm.billing.regionSelect);
            if (await regionSelect.isVisible()) {
                await regionSelect.selectOption(address.regionId);
            } else {
                await page.fill(orderForm.billing.regionInput, address.region);
            }

            await page.fill(orderForm.billing.postcode, address.postcode);
            await page.fill(orderForm.billing.telephone, address.telephone);

            // The address reaches the quote when a field loses focus, and the
            // shipping rates are quoted against the quote. Without this the
            // rates are requested for an address the server has not been told
            // about yet.
            await page.locator(orderForm.billing.telephone).blur();
            await reloads.settled();
        },

        async requestShippingRates(): Promise<void> {
            await page.locator(orderForm.getShippingRates).first().click();
            await reloads.settled();
        },

        async chooseFlatRate(): Promise<void> {
            await page.locator(orderForm.flatRate).check();
            await reloads.settled();
        },

        /**
         * Makes sure Check / Money order is the chosen method, whichever way
         * the store has rendered the payment block.
         *
         * A store that offers exactly one payment method -- which a shipped
         * store does -- has the admin apply it as soon as the order has a
         * total, and the block collapses to a summary line with the radio
         * still in the DOM, checked and hidden. So this expands the block
         * only if it has collapsed, and checks the radio only if the store
         * has not already. On a store with several active methods this is the
         * real choice; on a shipped one it is a no-op, and both have to work.
         */
        async chooseCheckMoneyOrder(): Promise<void> {
            const summary = page.locator(orderForm.paymentSummaryLink);
            if (!(await checkMoneyOrder.isVisible()) && (await summary.count())) {
                await summary.first().click();
                await reloads.settled();
            }

            if (!(await checkMoneyOrder.isChecked())) {
                await checkMoneyOrder.check();
                await reloads.settled();
            }
        },

        /** The form's totals block, as numbers. */
        async totals(): Promise<{ subtotal: number; grandTotal: number }> {
            return {
                subtotal: parseMoney(await totals.locator(orderForm.subtotalRow).first().innerText()),
                grandTotal: parseMoney(await totals.locator(orderForm.grandTotalRow).first().innerText()),
            };
        },

        async submit(): Promise<void> {
            await page.locator(orderForm.submit).click();
        },
    };
}

/** A saved order's page in the admin, and the buttons that act on it. */
export function orderView(page: Page) {
    const totalOf = async (selector: string) => parseMoney(await page.locator(selector).first().innerText());

    return {
        body: page.locator('body'),
        bodyClass: orderForm.viewBodyClass,
        title: page.locator(adminSelectors.pageTitle),
        savedMessage: page.locator(orderForm.saved),
        status: page.locator(orderForm.orderStatus),
        invoiceButton: page.locator(orderForm.invoiceButton),
        shipButton: page.locator(orderForm.shipButton),
        creditMemoButton: page.locator(orderForm.creditMemoButton),

        async open(orderId: string): Promise<void> {
            await page.goto(adminUrl(`sales/order/view/order_id/${orderId}/`));
        },

        /** The order's increment id, which the page is titled with: "#000000001". */
        async incrementId(): Promise<string> {
            return (await page.locator(adminSelectors.pageTitle).innerText()).trim().replace(/^#/, '');
        },

        /**
         * The order's entity id, from the URL. Every admin sales route
         * addresses an order by it, never by the increment id a person reads.
         */
        orderId(): string {
            return page.url().match(/order_id\/(\d+)/)?.[1] ?? '';
        },

        /** The saved order's line for a sku, read from the order, not the form. */
        item(sku: string) {
            const row = page.locator(orderForm.orderedItemRows).filter({ hasText: sku }).first();

            return { row, orderedQty: row.locator(orderForm.orderedQty) };
        },

        totalPaid: () => totalOf(orderForm.viewTotalPaid),
        totalDue: () => totalOf(orderForm.viewTotalDue),
        totalRefunded: () => totalOf(orderForm.viewTotalRefunded),
    };
}

/** The new-invoice, new-shipment and new-credit-memo pages, which share a form. */
export function orderDocument(page: Page) {
    return {
        title: page.locator(adminSelectors.pageTitle),
        emailCopy: page.locator(orderForm.emailCopy),

        async invoiceGrandTotal(): Promise<number> {
            return parseMoney(await page.locator(orderForm.invoiceGrandTotal).first().innerText());
        },

        async creditMemoGrandTotal(): Promise<number> {
            return parseMoney(await page.locator(orderForm.creditMemoGrandTotal).first().innerText());
        },

        /**
         * Submits the document by its button's label -- "Submit Invoice",
         * "Submit Shipment", "Refund Offline" -- since the three pages share
         * one unlabelled button class.
         */
        async submit(label: string): Promise<void> {
            await page.locator(orderForm.submitDocument).filter({ hasText: label }).first().click();
        },
    };
}
