import { newCouponCode, newGuest } from '../data';
import { expect, test } from '../fixtures';
import { shop } from '../storefront/shop';
import { asShopper, parseMoney } from '../storefront/support';
import { adminApi } from './rest';

/**
 * A coupon, from the rule that makes it to the order that uses it.
 *
 * The rule is made through the REST API rather than the admin form, and that
 * is the point rather than a shortcut. Integrations -- ERPs, marketing tools,
 * anything that hands out codes -- make rules this way, and the API has its
 * own conversion layer between what it is sent and what is saved:
 * Magento_SalesRule's Converter\ToModel. Mage-OS 4.2.0 fixed one such
 * conversion (mageos-magento2#500): the free shipping constants
 * RuleInterface defines, like MATCHING_ITEMS_ONLY, were accepted with an
 * HTTP 200 and saved as "no free shipping". So this rule asks for free
 * shipping by its constant, checks what was stored, and then checks the cart
 * actually ships for free -- which is what a merchant would have noticed.
 *
 * MATCHING_ITEMS_ONLY rather than FREE_WITH_MATCHING_ITEMS, and that is
 * measured, not preferred. The latter frees the shipment as a whole: it sets
 * the address's free_shipping flag and leaves the items' alone. Flat Rate
 * counts free items and nothing else -- upstream removed its address check on
 * purpose in MAGETWO-63844 -- so on a stock store, where the Free Shipping
 * carrier that does read the address flag is disabled, a whole-shipment rule
 * leaves Flat Rate at full price. Probed on 4.2.0: whole-shipment, address
 * flag 1, items false, Flat Rate $5; matching items, items true, $0.
 *
 * It lives with the admin specs because it needs the admin's credentials, and
 * the admin project is the one a storefront-only run of this suite skips. The
 * shopping half runs as a visitor (asShopper).
 *
 * Every amount is checked against another amount the store rendered, never a
 * literal: the discount is 10% of whatever the cart's subtotal turned out to
 * be.
 */

const discountPercent = 10;

test.describe('Coupons', () => {
    test('@admin a coupon made through the API discounts the cart and ships it free', { tag: ['@checkout', '@coupon', '@api'] }, async ({ page, request }) => {
        const { body, messages, catalog, product, cart, checkout, success } = shop(page);
        // Per attempt: a retry must not find the first attempt's coupon.
        const code = newCouponCode();
        const guest = newGuest();

        await test.step('the API makes a rule with free shipping and a coupon code', async () => {
            const api = await adminApi(request);

            const created = await api.createSalesRule({
                name: `Mage-OS e2e ${code}`,
                is_active: true,
                // The base website and the four groups a stock store ships:
                // NOT LOGGED IN, General, Wholesale, Retailer.
                website_ids: [1],
                customer_group_ids: [0, 1, 2, 3],
                coupon_type: 'SPECIFIC_COUPON',
                simple_action: 'by_percent',
                discount_amount: discountPercent,
                // The constant, not the number it is stored as. Before #500
                // this saved as 0.
                simple_free_shipping: 'MATCHING_ITEMS_ONLY',
                stop_rules_processing: false,
            });
            expect(created.status(), `the rule should be created: ${await created.text()}`).toBe(200);
            const ruleId = (await created.json()).rule_id as number;

            // What was stored, read back the way an integration would. The
            // API answered 200 before the fix too, so the answer to the POST
            // proves nothing; 1 is OfflineShipping's FREE_SHIPPING_ITEM.
            const stored = await api.getSalesRule(ruleId);
            expect(stored.status()).toBe(200);
            expect(
                String((await stored.json()).simple_free_shipping),
                'MATCHING_ITEMS_ONLY should be stored as free shipping for matching items (1)',
            ).toBe('1');

            const coupon = await api.createCoupon({ rule_id: ruleId, code, type: 0, is_primary: true });
            expect(coupon.status(), `the coupon should be created: ${await coupon.text()}`).toBe(200);
        });

        let subtotal = 0;

        await test.step('a visitor puts a product in the cart and is quoted shipping', async () => {
            await asShopper(page);
            await catalog.openHome();

            await expect(catalog.navCategories.first()).toBeVisible();
            await catalog.openFirstCategory();
            await catalog.listedProductLinks.first().click();
            await expect(body).toHaveClass(/catalog-product-view/);

            await product.addToCart();
            await expect(product.addedMessage).toContainText('to your shopping cart');

            await cart.open();
            await expect(cart.items).toHaveCount(1);

            subtotal = parseMoney(await cart.subtotal.first().innerText());
            expect(subtotal, 'the cart should have a subtotal').toBeGreaterThan(0);

            // Free shipping is only an assertion if shipping cost something
            // without it.
            await expect
                .poll(async () => parseMoney(await cart.shipping.first().innerText()), {
                    message: 'Flat Rate should charge for shipping before the coupon',
                })
                .toBeGreaterThan(0);
            await expect(cart.discount).toHaveCount(0);
        });

        await test.step('a code nobody issued is refused', async () => {
            // The control. A cart that accepted any code would satisfy every
            // assertion in the next step.
            const bogus = `NOT-${code}`;
            await cart.applyCoupon(bogus);

            await expect(messages.error).toContainText(`The coupon code "${bogus}" is not valid.`);
            await expect(cart.discount).toHaveCount(0);
        });

        await test.step('the issued code takes 10% off and the shipping', async () => {
            await cart.applyCoupon(code);

            await expect(messages.success).toContainText(`You used coupon code "${code}".`);

            // The totals are drawn by Knockout after the shipping estimate
            // comes back, so each is polled rather than read once.
            await expect
                .poll(async () => parseMoney(await cart.discount.first().innerText()), {
                    message: `the discount should be ${discountPercent}% of the ${subtotal} subtotal`,
                })
                .toBeCloseTo(-(subtotal * discountPercent) / 100, 1);
            await expect
                .poll(async () => parseMoney(await cart.shipping.first().innerText()), {
                    message: 'the coupon should make shipping free',
                })
                .toBe(0);

            const discount = parseMoney(await cart.discount.first().innerText());
            const grandTotal = parseMoney(await cart.grandTotal.first().innerText());
            expect(grandTotal, 'the order total should be the subtotal less the discount').toBeCloseTo(
                subtotal + discount,
                2,
            );
        });

        await test.step('checkout keeps the discount and the free shipping', async () => {
            await cart.proceedToCheckout();
            await expect(checkout.email).toBeVisible();
            await checkout.enterGuestAddress(guest);

            await expect(checkout.flatRate, 'Flat Rate should still be offered').toBeVisible();
            await expect
                .poll(async () => parseMoney(await checkout.flatRatePrice.innerText()), {
                    message: 'Flat Rate should cost nothing with the coupon applied',
                })
                .toBe(0);
            await checkout.chooseFlatRate();
            await checkout.continueToPayment();

            await expect(checkout.paymentSection).toBeVisible();
            await expect(checkout.summary.discount).toBeVisible();
            expect(
                parseMoney(await checkout.summary.shipping.first().innerText()),
                'the order summary should charge nothing for shipping',
            ).toBe(0);
            const discount = parseMoney(await checkout.summary.discount.innerText());
            expect(discount, 'the order summary should carry the cart discount').toBeCloseTo(
                -(subtotal * discountPercent) / 100,
                1,
            );
            const grandTotal = parseMoney(await checkout.summary.grandTotal.innerText());
            expect(grandTotal, 'the order total should be the subtotal less the discount').toBeCloseTo(
                subtotal + discount,
                2,
            );

            await expect(checkout.checkMoneyOrder).toBeChecked();
            await checkout.placeOrder();

            await expect(page).toHaveURL(/checkout\/onepage\/success/);
            await expect(success.block).toContainText(/\d{9}/);
        });
    });
});
