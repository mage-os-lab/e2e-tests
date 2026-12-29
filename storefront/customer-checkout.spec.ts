import { expect, test } from '../fixtures';
import { newShopper, shopperAddress } from '../data';
import { account } from './account';
import { shop } from './shop';

/**
 * Checkout as a signed-in customer, which is not the guest path with a
 * session attached.
 *
 * guest-checkout.spec.ts already walks catalog -> cart -> shipping -> payment
 * -> order, so this spec is written around the four things that only happen
 * when the shopper has an account, each measured on this store rather than
 * assumed:
 *
 * - The address book. A customer saves an address through
 *   Magento_Customer's own form, and the first one saved becomes the default
 *   for billing and shipping. Nothing else in this suite touches
 *   customer_address_entity from the storefront.
 * - Checkout reading it. The saved address arrives preselected and the email
 *   step is not rendered at all -- #customer-email is not in the page, where
 *   a guest gets it as the first thing to fill. So checkout is proving it
 *   knows who is shopping, which is a different code path from the guest
 *   quote entirely.
 * - The order belonging to someone. A guest order is attached to an email
 *   address; this one is attached to a customer id, and that association is
 *   what makes the next two assertions possible.
 * - The account keeping it. My Orders lists the increment id, and the order
 *   page renders the sku that was bought. A release where orders place but do
 *   not appear in the customer's account passes every other test here.
 *
 * It asserts the increment id the success page gave it on all three pages, so
 * what is being checked is that one order moved through, not that each page
 * renders something plausible.
 *
 * Like every spec here it buys whatever the catalogue lists first, which is
 * not the same product everywhere -- CI's first product is the fixture
 * configurable and a store that has had an admin spec run against it lists a
 * simple one. So the assertions below are product-type independent on
 * purpose, and the final step says what that costs.
 */

test.describe('Signed-in checkout', () => {
    test(
        'places an order on a saved address and keeps it in the account',
        { tag: ['@checkout', '@customer'] },
        async ({ page }) => {
            const { body, pageTitle, catalog, product, checkout, success } = shop(page);
            const shopper = account(page);
            const customer = newShopper();
            let sku = '';
            let productName = '';
            let orderNumber = '';

            await test.step('a shopper has an account', async () => {
                await shopper.register(customer);

                // Registration signs the customer in, so there is no sign-in
                // step here. customer-account.spec.ts owns the form itself;
                // this only needs the session it opens.
                await expect(page).toHaveURL(/\/customer\/account\/?$/);
                await expect(shopper.successMessage).toContainText('Thank you for registering with');
            });

            await test.step('the address book takes a shipping address', async () => {
                const { addressBook } = shopper;
                await addressBook.openNew();
                await expect(body).toHaveClass(/customer-address-form/);

                // The form arrives knowing whose it is. Asserted before
                // anything is typed: a new-address form that does not carry
                // the customer's name is reading the wrong entity, and that
                // would otherwise be invisible -- the address saves either
                // way.
                await expect(
                    addressBook.firstName,
                    'the account form should prefill the customer name',
                ).toHaveValue(customer.firstName);
                await expect(addressBook.lastName).toHaveValue(customer.lastName);

                await addressBook.save();

                await expect(body).toHaveClass(/customer-address-index/);
                await expect(shopper.successMessage).toContainText('You saved the address.');

                // Read back out of the database, through the Address Book's
                // own rendering of it. The first address a customer saves is
                // made default for billing and shipping, which is why
                // checkout can preselect it below.
                await expect(
                    addressBook.defaultBilling,
                    'the first saved address should become the default billing address',
                ).toContainText(shopperAddress.street);
                await expect(addressBook.defaultBilling).toContainText(shopperAddress.city);
            });

            await test.step('the signed-in shopper fills a cart', async () => {
                await catalog.openHome();
                await expect(
                    catalog.navCategories.first(),
                    'the fixture categories should appear in the main navigation',
                ).toBeVisible();
                await catalog.openFirstCategory();
                await catalog.openFirstProduct();

                await expect(body).toHaveClass(/catalog-product-view/);
                productName = ((await product.title.textContent()) ?? '').trim();
                sku = ((await product.sku.textContent()) ?? '').trim();
                expect(sku, 'a product page should render a sku').not.toBe('');

                await product.addToCart();

                await expect(product.addedMessage).toContainText('to your shopping cart');
                // The counter comes from customer-data, which for a signed-in
                // shopper is a different section payload than a guest's.
                await expect(product.minicartCounter).toHaveText('1');
            });

            await test.step('checkout already knows the shopper and the address', async () => {
                await checkout.open();

                // Not a visibility check: for a signed-in shopper the email
                // step is not rendered at all. Measured on this store, zero
                // copies of it in the page, where a guest gets one.
                await expect(
                    checkout.email,
                    'checkout should not ask a signed-in customer for an email address',
                ).toHaveCount(0);

                await expect(
                    checkout.selectedAddress,
                    'the default address should arrive preselected, not as an empty form',
                ).toBeVisible();
                await expect(checkout.selectedAddress).toContainText(shopperAddress.street);
                await expect(checkout.selectedAddress).toContainText(shopperAddress.postcode);

                // The new-address form is in the DOM and hidden -- it is the
                // New Address popup. Hidden is the assertion; absent would be
                // wrong and present would mean nothing.
                await expect(
                    checkout.shippingForm,
                    'a shopper with a saved address should not be shown an empty address form',
                ).not.toBeVisible();

                await expect(checkout.flatRate, 'Flat Rate should be offered for the saved address').toBeVisible();
                await checkout.chooseFlatRate();
                await checkout.continueToPayment();
            });

            await test.step('the payment step places the order', async () => {
                await expect(checkout.paymentSection).toBeVisible();

                // The recap the payment step renders, which is the server's
                // view of the address the quote now carries rather than the
                // selection made a moment ago.
                await expect(checkout.shipTo.first()).toContainText(shopperAddress.street);

                await expect(checkout.checkMoneyOrder, 'Check / Money order should be available').toBeChecked();
                await checkout.placeOrder();
            });

            await test.step('the order confirms with a link to itself', async () => {
                await expect(page).toHaveURL(/checkout\/onepage\/success/);
                await expect(success.title).toContainText('Thank you for your purchase');

                // A guest gets a bare span here. A customer who can open the
                // order gets a link to it, and that link is the association
                // between the order and the account being asserted -- so the
                // href is checked, not just the digits.
                await expect(success.orderLink, 'a signed-in shopper should get a link to the order').toBeVisible();
                await expect(success.orderLink).toHaveAttribute('href', /sales\/order\/view\/order_id\/\d+/);

                orderNumber = ((await success.orderLink.textContent()) ?? '').trim();
                expect(orderNumber, 'the success page should name an increment id').toMatch(/^\d{9}$/);
            });

            await test.step('My Orders lists the order', async () => {
                const { orders } = shopper;
                await orders.openHistory();
                await expect(body).toHaveClass(/sales-order-history/);

                // One row, because the account was created in this test: a
                // grid that showed another customer's orders would be a
                // serious defect and this is where it would show.
                await expect(orders.rows, 'a new account should list exactly the order it just placed').toHaveCount(1);

                const row = orders.row(0);
                await expect(row.id).toHaveText(orderNumber);
                await expect(row.status, 'a Check / Money order order should be Pending').toHaveText('Pending');

                await row.open();
            });

            await test.step('the order page renders what was bought', async () => {
                const { order } = shopper;
                await expect(body).toHaveClass(/sales-order-view/);
                await expect(pageTitle).toContainText(orderNumber);
                await expect(order.status).toHaveText('Pending');

                // The product name, not the sku, is what identifies this line
                // as the thing that was bought. A configurable's order line
                // carries the *child* sku while its product page shows the
                // parent's, and the page never rewrites what it shows when an
                // option is chosen -- measured: a page reading "Configurable
                // Product 1" becomes an order line reading "Configurable
                // Product 1 - option 1". The parent name is on both pages.
                await expect(
                    order.itemNames,
                    'the order should name the product that was added to the cart',
                ).toContainText(productName);

                // Which leaves the sku assertable through the rule that
                // explains that difference rather than around it: a line with
                // chosen options carries a variant's own sku, a line without
                // them carries the product's. Both are worth failing on, and
                // which kind of product the catalogue happens to list first
                // is not this spec's business -- CI and a local store already
                // disagree about it.
                if ((await order.itemOptions.count()) === 0) {
                    await expect(
                        order.itemSkus,
                        'a line with no options should carry the sku the product page showed',
                    ).toHaveText(sku);
                } else {
                    await expect(
                        order.itemSkus,
                        'a configured line should carry a variant sku of its own',
                    ).not.toBeEmpty();
                }
            });
        },
    );
});
