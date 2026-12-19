import { newOrderCustomer } from '../data';
import { expect, test } from '../fixtures';
import { orderCreateForm, orderDocument, orderView } from './order-create';
import { adminGrid, adminUrl } from './support';

/**
 * Placing an order from the admin, which is how a merchant takes a phone
 * order and the only part of the sales flow a storefront spec cannot reach.
 *
 * It is a different code path from guest-checkout.spec.ts, not a second run
 * at the same one. The storefront builds a quote through the REST API and
 * Magento_Checkout's knockout components; this page builds one through
 * Magento\Sales\Controller\Adminhtml\Order\Create and a Prototype-era form
 * that re-renders itself on the server after every change. They share the
 * quote model, the shipping and payment method pools and the order placement,
 * and nothing else.
 *
 * ## Why every step waits
 *
 * Every change on the form re-renders part of it on the server, and the next
 * action's target often does not exist until that lands. order-create.ts
 * waits for those reloads to stop after every interaction; see formReloads
 * there for why it tracks requests rather than timing.
 *
 * ## Why it goes on to invoice and ship
 *
 * Placing the order is only the first transition. An order that is created and
 * then cannot be invoiced or shipped is a store that cannot be run, and
 * nothing before this spec's last three steps touches that: the invoice and
 * the shipment are separate entities with their own grids, their own sequence
 * tables and their own totals, and creating them is what moves the order
 * through new -> processing -> complete.
 *
 * They are steps of this test rather than a spec of their own because they
 * need an order that nothing else has invoiced, and placing one costs the
 * dozen round trips above. A second spec would pay that twice to assert
 * something this one is already holding in its hand. The credit memo at the
 * end is there for the same reason, and it is the one document that can only
 * be made from an order already paid for: new -> processing -> complete ->
 * closed is the whole of the order state machine a store with no gateway
 * credentials can reach.
 */


test.describe('Creating an order in the admin', () => {
    // Long by design: a dozen server round trips, each re-rendering part of
    // the form, on a store that may also be building static assets.
    test.setTimeout(300_000);

    test('@admin takes an order from placed to refunded', async ({ page }) => {
        const form = orderCreateForm(page);
        const order = orderView(page);
        const document = orderDocument(page);
        const customer = newOrderCustomer();
        const quantity = 2;

        let sku = '';
        let productName = '';
        let unitPrice = 0;

        await test.step('the create-order page opens on a new customer', async () => {
            await form.open();

            await expect(form.body).toHaveClass(form.bodyClass);
            // "Create New Order in Default Store View" on a single-store
            // install. A store with more than one view asks which one first,
            // which this spec would have to answer -- so the title is worth
            // asserting: it is how that difference shows up.
            await expect(form.title).toContainText('Create New Order');

            await form.startNewCustomer();

            // The account section is what the new-customer choice renders.
            await expect(form.email).toBeVisible();
            await expect(form.customerGroup).not.toHaveValue('');
        });

        await test.step('a fixture product goes on the order', async () => {
            await form.openProductSearch();
            await expect(form.searchGrid).toBeVisible();

            // product_dynamic matches every fixture simple.
            await form.searchBySku('product_dynamic');
            await expect(form.searchRows.first(), 'the fixture catalog should fill this grid').toBeVisible();

            const product = await form.readFixtureProduct(form.searchRows.first());
            expect(product.sku, `the row should carry a fixture sku; it reads: ${product.cells.join(' | ')}`).not.toBe('');
            expect(product.unitPrice, 'the row should carry a price').toBeGreaterThan(0);
            ({ sku, name: productName, unitPrice } = product);

            await form.addToOrder(product, quantity);

            await expect(form.itemsGrid).toContainText(sku);
            await expect(form.itemsGrid, 'the items grid should report what it holds').toContainText('1 product(s)');
        });

        await test.step('the order gets an account and an address', async () => {
            await form.enterCustomer(customer);
        });

        let shipping = 0;
        let grandTotal = 0;

        await test.step('the carrier quotes a rate and the method is chosen', async () => {
            await form.requestShippingRates();

            // Flat Rate is active in a shipped store
            // (OfflineShipping's config.xml: carriers/flatrate/active = 1),
            // which is what makes it the right method for a release gate: no
            // credentials, no external service, and it still goes through the
            // carrier pool and the rate request.
            await expect(form.flatRate, 'flat rate should be offered for a complete address').toBeVisible();
            await form.chooseFlatRate();

            await expect(form.shippingSection).toContainText('Flat Rate');
        });

        await test.step('check / money order takes the payment', async () => {
            // Attached, not visible: a store with one active payment method
            // applies it and collapses the block, leaving the radio checked
            // and hidden. Measured: asserting visibility fails with
            // `unexpected value "hidden"`, which reads as a missing payment
            // method rather than as one that was already chosen.
            await expect(
                form.checkMoneyOrder,
                'check / money order should be offered; it is active in a shipped store',
            ).toBeAttached();

            await form.chooseCheckMoneyOrder();

            await expect(form.checkMoneyOrder).toBeChecked();
            await expect(form.paymentSection).toContainText('Check / Money order');

            const totals = await form.totals();
            grandTotal = totals.grandTotal;
            shipping = grandTotal - totals.subtotal;

            // The same arithmetic the cart spec checks on the storefront,
            // against the same collectors through a different front end.
            expect(totals.subtotal, `${unitPrice} x ${quantity} should be the order subtotal`).toBeCloseTo(
                unitPrice * quantity,
                2,
            );
            expect(grandTotal, 'the grand total should include shipping').toBeGreaterThan(totals.subtotal);
            expect(shipping, 'flat rate should charge for the shipment').toBeGreaterThan(0);
        });

        let incrementId = '';
        let orderId = '';

        await test.step('submitting it creates the order', async () => {
            await form.submit();

            await expect(order.savedMessage).toContainText('You created the order.');
            await expect(page).toHaveURL(/\/sales\/order\/view\/order_id\/\d+/);
            await expect(order.body).toHaveClass(order.bodyClass);

            // Pending is what an offline payment method leaves an order on.
            // A store whose order status mapping is broken reaches this page
            // and shows something else.
            await expect(order.status).toHaveText('Pending');

            incrementId = await order.incrementId();
            expect(incrementId, 'the order view is titled with the increment id').toMatch(/^\d+$/);

            // Kept because the steps after the grid have to come back here.
            orderId = order.orderId();
            expect(orderId, `the order view URL should carry an entity id: ${page.url()}`).toMatch(/^\d+$/);

            const item = order.item(sku);
            await expect(item.row, 'the saved order should hold the product that was added').toBeVisible();
            await expect(item.row).toContainText(productName);
            await expect(item.orderedQty).toContainText(String(quantity));
        });

        await test.step('the order grid lists it', async () => {
            // Asserted here, and deliberately not asserted in
            // create-customer.spec.ts, because the two grids behave
            // differently and the difference is in the shipped
            // configuration: sales/general/async_indexing is 0, so
            // sales_order_grid is written in the same request that saves the
            // order, while the customer grid waits for an indexer that this
            // store has no cron to run. One is a fair assertion and the other
            // is a red test against a working store.
            await page.goto(adminUrl('sales/order/'));

            const grid = adminGrid(page, 'sales_order_grid');
            await grid.ready();
            await grid.startUnfiltered();
            await grid.filterBy('increment_id', incrementId);

            await expect(grid.rows).toHaveCount(1);
            await expect(grid.rows.first()).toContainText(incrementId);
            await expect(grid.rows.first()).toContainText('Pending');

            // Left clean: grid filters are saved per admin user in
            // ui_bookmark, so a filter this spec leaves behind is a filter
            // the next spec inherits.
            await grid.clearFilters();
        });

        await test.step('invoicing it takes the payment', async () => {
            await order.open(orderId);

            await expect(
                order.invoiceButton,
                'a pending order paid by an offline method should offer an invoice',
            ).toBeVisible();
            await order.invoiceButton.click();

            await expect(page).toHaveURL(/order_invoice\/new/);
            await expect(document.title).toContainText('New Invoice');

            // Deliberately left alone rather than cleared. It ships unchecked
            // -- Invoice\Create\Items renders no checked attribute -- and
            // this spec depends on that: a store that pre-checked it would
            // have this step send mail through whatever transport the gate
            // installed, and the failure would surface as a mail error on an
            // invoice that was otherwise fine.
            await expect(
                document.emailCopy,
                'the invoice email should be opt-in, so this spec sends none',
            ).not.toBeChecked();

            expect(
                await document.invoiceGrandTotal(),
                'the default invoice should be for the whole order',
            ).toBeCloseTo(grandTotal, 2);

            await document.submit('Submit Invoice');

            await expect(order.savedMessage).toContainText('The invoice has been created.');
            await expect(page).toHaveURL(new RegExp(`sales/order/view/order_id/${orderId}`));

            // The first real transition: new -> processing. A store whose
            // status mapping is broken creates the invoice and leaves the
            // order where it was.
            await expect(order.status, 'an invoiced order is no longer pending').toHaveText('Processing');

            // Check / money order cannot capture, so Invoice::register()
            // marks the invoice paid as it creates it and the order's paid
            // total is the whole amount. On a gateway method this would be
            // zero until the capture came back, which is why this assertion
            // belongs with the offline method the gate installs rather than
            // in a helper that claims to hold for any payment.
            expect(await order.totalPaid(), 'an offline invoice is paid as it is created').toBeCloseTo(grandTotal, 2);
            expect(await order.totalDue(), 'a fully invoiced order has nothing left due').toBeCloseTo(0, 2);
        });

        await test.step('shipping it completes it', async () => {
            await expect(order.shipButton, 'an invoiced order should still be shippable').toBeVisible();
            await order.shipButton.click();

            await expect(page).toHaveURL(/order_shipment\/new/);
            await expect(document.title).toContainText('New Shipment');

            await document.submit('Submit Shipment');

            await expect(order.savedMessage).toContainText('The shipment has been created.');
            await expect(order.status, 'invoiced and shipped in full is what Complete means').toHaveText('Complete');

            // Asserted by absence, which is the only way this page states it:
            // canInvoice() and canShip() are both false once every item is
            // invoiced and shipped, and Order\View::_construct then adds
            // neither button. An order that still offers them is one whose
            // item quantities did not move.
            await expect(order.invoiceButton, 'a fully invoiced order should not offer another invoice').toHaveCount(0);
            await expect(order.shipButton, 'a fully shipped order should not offer another shipment').toHaveCount(0);
        });

        await test.step('refunding it closes it', async () => {
            await expect(order.creditMemoButton, 'an order that has been paid for should be refundable').toBeVisible();
            await order.creditMemoButton.click();

            await expect(page).toHaveURL(/order_creditmemo\/new/);
            // "New Memo", not "New Credit Memo". Asserted because it is the
            // one of these three pages whose heading does not read the way
            // the button that reached it does.
            await expect(document.title).toContainText('New Memo');

            await expect(document.emailCopy, 'the credit memo email should be opt-in too').not.toBeChecked();

            // The memo arrives filled in for the whole order: the item rows
            // carry their ordered quantity and creditmemo[shipping_amount]
            // is prefilled with the shipping that is still refundable, so
            // submitting it as it stands refunds everything. If a release
            // ever stopped prefilling the shipping, this is the assertion
            // that says so -- the refund would simply come up short.
            expect(
                await document.creditMemoGrandTotal(),
                'the default memo should refund the whole order, shipping included',
            ).toBeCloseTo(grandTotal, 2);

            // Refund Offline is the only button an offline method offers --
            // Creditmemo\Create\Items adds "Refund" as well only when the
            // payment can refund online. Submitting by label means a store
            // that did offer both does not have this step pick by accident.
            await document.submit('Refund Offline');

            await expect(order.savedMessage).toContainText('You created the credit memo.');
            await expect(page).toHaveURL(new RegExp(`sales/order/view/order_id/${orderId}`));

            // The last transition this store can reach: complete -> closed.
            await expect(order.status, 'an order refunded in full is closed').toHaveText('Closed');

            expect(await order.totalRefunded(), 'the whole amount should be refunded').toBeCloseTo(grandTotal, 2);

            // Asserted by absence again: canCreditmemo() compares what was
            // paid against what was refunded, so a second memo is offered
            // only if the first one did not account for everything.
            await expect(
                order.creditMemoButton,
                'a fully refunded order should not offer another credit memo',
            ).toHaveCount(0);
        });

        await test.step('every document is listed under the order it belongs to', async () => {
            // The same synchronous-grid argument as the order grid above:
            // sales/general/async_indexing is 0, so sales_invoice_grid,
            // sales_shipment_grid and sales_creditmemo_grid are each written
            // in the request that saves their entity. These are three grids
            // over three tables, so a release that broke one of their
            // indexers would leave the order grid above green.
            await page.goto(adminUrl('sales/invoice/'));

            const invoices = adminGrid(page, 'sales_order_invoice_grid');
            await invoices.ready();
            await invoices.startUnfiltered();
            await invoices.filterBy('order_increment_id', incrementId);

            await expect(invoices.rows).toHaveCount(1);
            await expect(invoices.rows.first()).toContainText(incrementId);
            // Still Paid after the refund: refunding the order does not
            // unpay its invoice, it adds a credit memo beside it.
            await expect(invoices.rows.first(), 'the invoice should be listed as paid').toContainText('Paid');
            await invoices.clearFilters();

            await page.goto(adminUrl('sales/shipment/'));

            const shipments = adminGrid(page, 'sales_order_shipment_grid');
            await shipments.ready();
            await shipments.startUnfiltered();
            await shipments.filterBy('order_increment_id', incrementId);

            await expect(shipments.rows).toHaveCount(1);
            await expect(shipments.rows.first()).toContainText(incrementId);
            await shipments.clearFilters();

            await page.goto(adminUrl('sales/creditmemo/'));

            const memos = adminGrid(page, 'sales_order_creditmemo_grid');
            await memos.ready();
            await memos.startUnfiltered();
            await memos.filterBy('order_increment_id', incrementId);

            await expect(memos.rows).toHaveCount(1);
            await expect(memos.rows.first()).toContainText(incrementId);
            await expect(memos.rows.first(), 'the memo should be listed as refunded').toContainText('Refunded');
            await memos.clearFilters();
        });
    });
});
