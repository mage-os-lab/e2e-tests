import { newGuest } from '../data';
import { expect, test } from '../fixtures';
import { mailhogUrl, mailTo } from '../mailbox';
import { shop } from './shop';

// The deepest path a storefront check can walk: catalog -> product -> cart ->
// shipping -> payment -> order. It touches the layered navigation, the price
// index, the quote, the shipping and payment method pools, the order
// placement and the private-content sections that Varnish punches holes for.
// If a release breaks any of those, this fails and the homepage check does not.
//
// It needs a salable product, which a bare setup:install does not have. See
// fixtures/mageos-e2e.xml.

test.describe('Guest checkout', () => {
    test('places an order as a guest', { tag: ['@checkout', '@guest'] }, async ({ page, request }) => {
        const { body, catalog, product, cart, checkout, success } = shop(page);
        const guest = newGuest();
        let incrementId = '';

        await test.step('a category in the main navigation lists products', async () => {
            await catalog.openHome();
            await expect(
                catalog.navCategories.first(),
                'the fixture categories should appear in the main navigation',
            ).toBeVisible();

            await catalog.openFirstCategory();

            await expect(body).toHaveClass(/catalog-category-view/);
            // An empty category still renders the listing wrapper, so this
            // asserts an item: a priced, indexed, in-stock product.
            await expect(catalog.productItems.first()).toBeVisible();
        });

        await test.step('the product page offers the product for sale', async () => {
            await catalog.openFirstProduct();

            await expect(body).toHaveClass(/catalog-product-view/);
            await expect(product.title).toBeVisible();
            // A price proves the price index ran. Out-of-stock or unindexed
            // products render a page but no add-to-cart button.
            await expect(product.price.first()).toBeVisible();
            await expect(product.addToCartButton).toBeEnabled();
        });

        await test.step('adding to the cart updates the minicart', async () => {
            await product.addToCart();

            // customer-data arrives over a separate /customer/section/load
            // request that Varnish must not have cached. A stale minicart here
            // is a real bug, so assert the counter, not just the message.
            await expect(product.addedMessage).toContainText('to your shopping cart');
            await expect(product.minicartCounter).toHaveText('1');
        });

        await test.step('the cart holds the line item', async () => {
            await cart.open();

            await expect(body).toHaveClass(/checkout-cart-index/);
            await expect(cart.itemNames).toHaveCount(1);
            await expect(cart.proceedToCheckoutButton).toBeEnabled();
        });

        await test.step('the shipping step accepts a guest address and a rate', async () => {
            await cart.proceedToCheckout();

            await expect(checkout.email).toBeVisible();
            await checkout.enterGuestAddress(guest);

            // The rate pool is requested from the server once the address is
            // complete. No rate means no checkout, which is a release blocker.
            await expect(
                checkout.flatRate,
                'Flat Rate should be offered for the shipping address',
            ).toBeVisible();
            await checkout.chooseFlatRate();
            await checkout.continueToPayment();
        });

        await test.step('the payment step places the order', async () => {
            await expect(checkout.paymentSection).toBeVisible();

            // Check / Money order is active by default and is the only method
            // on a store with no gateway credentials, so it is already
            // selected. Assert rather than click, so a store that offers
            // nothing fails here instead of timing out on Place Order.
            await expect(checkout.checkMoneyOrder, 'Check / Money order should be available').toBeChecked();

            await checkout.placeOrder();
        });

        await test.step('the order is confirmed with an increment id', async () => {
            await expect(page).toHaveURL(/checkout\/onepage\/success/);
            // The confirmation copy is in the page heading; the increment id is
            // in the block below it.
            await expect(success.title).toContainText('Thank you for your purchase');
            await expect(success.block).toBeVisible();

            // An increment id proves the order was persisted, not just that a
            // success page rendered.
            await expect(success.block).toContainText(/\d{9}/);
            incrementId = await success.incrementId();
        });

        // The last thing an order does, and the only one a shopper is told
        // about after leaving the page: OrderSender renders the
        // sales_email_order_template and hands it to the mail transport in
        // the request that placed the order (sales_email/general/async_sending
        // ships 0). That covers the template engine, which renders the totals
        // and the items block a second time, away from the page, and
        // Magento_Email's Transport on its default sendmail branch. Not its
        // smtp branch: that is a store setting this gate leaves at default.
        await test.step('the shopper is emailed an order confirmation', async () => {
            if (!mailhogUrl) {
                test.info().annotations.push({
                    type: 'not checked',
                    description: 'E2E_MAILHOG_URL is not set, so the order confirmation email was not read.',
                });
                return;
            }

            const mail = await mailTo(request, guest.email);

            // Exactly one. Two would mean the order was sent twice -- an
            // observer and a plugin both firing, say -- which a shopper sees
            // and a merchant gets complaints about.
            expect(mail, `one order confirmation should go to ${guest.email}`).toHaveLength(1);
            const [confirmation] = mail;

            // The shipped template's subject is "Your %store_name order
            // confirmation"; matched on the part that holds for any store name.
            expect(confirmation.subject).toMatch(/order confirmation/i);
            expect(
                confirmation.body,
                'the email should name the order the success page did',
            ).toContain(incrementId);
        });
    });
});
