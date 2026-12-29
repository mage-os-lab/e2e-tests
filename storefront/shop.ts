import { expect, type Page } from '@playwright/test';
import { type Address, type Person, shopperAddress } from '../data';
import { luma } from './luma';
import { awaitFormKey, fillAddressFields, selectRequiredOptions } from './support';

/**
 * The storefront's buying path, as a shopper walks it: catalog, product,
 * cart, checkout, success page.
 *
 * Each function here performs an interaction and waits for whatever it needs
 * to be safe -- a form key, a configurable's options -- and asserts nothing
 * about the outcome. The outcome is what a spec exists to prove, so it stays
 * in the spec, written against the locators this exposes.
 *
 * Selectors come from luma.ts, so a Hyva variant swaps the map and keeps
 * this file.
 */
export function shop(page: Page) {
    const body = page.locator('body');
    const shippingForm = page.locator(luma.shippingForm);
    const successBlock = page.locator(luma.successBlock);
    // The category/search listing, scoped: see luma.productList for why an
    // unscoped product item counts things that are not in the listing.
    const listing = page.locator(luma.productList);

    return {
        /** The body element, whose class names the page Magento rendered. */
        body,
        pageTitle: page.locator(luma.pageTitle),
        /** The session messages a page shows after a form posts. */
        messages: {
            success: page.locator(luma.successMessage),
            error: page.locator(luma.errorMessage),
        },

        /** What any storefront page carries, whichever page it is. */
        layout: {
            minicart: page.locator(luma.minicart),
            stylesheets: page.locator('link[rel="stylesheet"]'),

            /**
             * How many CSS rules the page's stylesheets parsed into. A
             * stylesheet that 404s is still a link element, so this is what
             * tells a store with an empty pub/static from one with styles.
             * Sheets the browser will not let a script read count as none.
             */
            async parsedCssRuleCount(): Promise<number> {
                return page.evaluate(() =>
                    Array.from(document.styleSheets).reduce((total, sheet) => {
                        try {
                            return total + sheet.cssRules.length;
                        } catch {
                            return total;
                        }
                    }, 0),
                );
            },
        },

        catalog: {
            navCategories: page.locator(luma.navCategory),
            productItems: page.locator(luma.productItem),
            /** The products in the listing on screen, scoped to it. */
            listedProducts: listing.locator(luma.productItem),
            /** Each listed product's name, as the link to its page. */
            listedProductLinks: listing.locator(luma.productItemLink),

            async openHome(): Promise<void> {
                await page.goto('/');
            },

            /** Follows the first category in the main navigation. */
            async openFirstCategory(): Promise<void> {
                await page.locator(luma.navCategory).first().click();
            },

            /** Follows the first product in the listing on screen. */
            async openFirstProduct(): Promise<void> {
                await page.locator(luma.productItemLink).first().click();
            },
        },

        product: {
            title: page.locator(luma.pageTitle),
            price: page.locator(luma.productPrice),
            sku: page.locator(luma.productSku),
            inStock: page.locator(luma.productStock),
            quantity: page.locator(luma.productQty),
            addToCartButton: page.locator(luma.addToCart),
            addedMessage: page.locator(luma.cartSuccess),
            minicartCounter: page.locator(luma.minicartCounter),

            /** See selectRequiredOptions for why this waits for the options. */
            async chooseRequiredOptions(): Promise<void> {
                await selectRequiredOptions(page);
            },

            async setQuantity(quantity: number): Promise<void> {
                await page.locator(luma.productQty).fill(String(quantity));
            },

            /**
             * Submits the add-to-cart form as it stands, once its form key is
             * one the server accepts. For a spec that has chosen the options
             * itself: choosing a swatch twice deselects it.
             */
            async submitToCart(): Promise<void> {
                await awaitFormKey(page);
                await page.locator(luma.addToCart).click();
            },

            /**
             * Chooses whatever options the product requires, waits for a
             * usable form key and submits. See selectRequiredOptions and
             * awaitFormKey for why each wait is load-order rather than
             * politeness.
             */
            async addToCart(): Promise<void> {
                await selectRequiredOptions(page);
                await awaitFormKey(page);
                await page.locator(luma.addToCart).click();
            },
        },

        cart: {
            items: page.locator(luma.cartItem),
            itemNames: page.locator(luma.cartItemName),
            itemQuantities: page.locator(luma.cartItemQty),
            itemPrices: page.locator(luma.cartItemPrice),
            itemSubtotals: page.locator(luma.cartItemSubtotal),
            subtotal: page.locator(luma.cartSubtotal),
            shipping: page.locator(luma.cartShipping),
            grandTotal: page.locator(luma.cartGrandTotal),
            /** The discount row, which only renders while a coupon applies. */
            discount: page.locator(luma.cartDiscount),
            couponInput: page.locator(luma.couponInput),
            proceedToCheckoutButton: page.locator(luma.proceedToCheckout),

            /**
             * Opens Apply Discount Code, types a code and applies it.
             *
             * The form is a collapsible that arrives closed on every load of
             * the cart, and a click before mage/collapsible has bound the
             * title does nothing -- the input then never shows. So this waits
             * for the widget to stamp aria-expanded on the title first, and
             * clicks only if it says closed. The apply button is type=button
             * and submits through the discountCode widget, behind a form key.
             */
            async applyCoupon(code: string): Promise<void> {
                const toggle = page.locator(luma.couponToggle);
                await expect(toggle, 'the discount form should initialise').toHaveAttribute(
                    'aria-expanded',
                    /true|false/,
                );
                if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
                    await toggle.click();
                }
                await page.locator(luma.couponInput).fill(code);
                await awaitFormKey(page);
                await page.locator(luma.couponApply).click();
            },

            async open(): Promise<void> {
                await page.goto('/checkout/cart/');
            },

            async proceedToCheckout(): Promise<void> {
                await page.locator(luma.proceedToCheckout).click();
            },
        },

        checkout: {
            email: page.locator(luma.checkoutEmail),
            shippingForm,
            /** The saved address checkout preselected for a signed-in shopper. */
            selectedAddress: page.locator(luma.checkoutSelectedAddress),
            /** The payment step's recap of where the order ships. */
            shipTo: page.locator(luma.checkoutShipTo),
            flatRate: page.locator(luma.shippingMethod),
            /** The price the shipping step quotes beside Flat Rate. */
            flatRatePrice: page
                .locator(luma.shippingMethodRow)
                .filter({ has: page.locator(luma.shippingMethod) })
                .locator('.price')
                .first(),
            /** The sidebar's totals, on the payment step. */
            summary: {
                discount: page.locator(luma.summaryDiscount),
                shipping: page.locator(luma.summaryShipping),
                grandTotal: page.locator(luma.summaryGrandTotal),
            },
            paymentSection: page.locator(luma.paymentSection),
            checkMoneyOrder: page.locator(luma.checkMoneyOrder),

            async open(): Promise<void> {
                await page.goto('/checkout/');
            },

            /**
             * Types a guest's email and shipping address.
             *
             * The name is the caller's -- a guest's name is whatever they type
             * -- and the address is the suite's, shared with the account that
             * customer-checkout.spec.ts saves one on.
             */
            async enterGuestAddress(guest: Person, address: Address = shopperAddress): Promise<void> {
                await page.locator(luma.checkoutEmail).fill(guest.email);
                await shippingForm.locator(luma.shippingFirstName).fill(guest.firstName);
                await shippingForm.locator(luma.shippingLastName).fill(guest.lastName);
                await fillAddressFields(shippingForm, address);
            },

            async chooseFlatRate(): Promise<void> {
                await page.locator(luma.shippingMethod).check();
            },

            async continueToPayment(): Promise<void> {
                await page.locator(luma.nextButton).click();
            },

            async placeOrder(): Promise<void> {
                await page.locator(luma.placeOrder).click();
            },
        },

        success: {
            title: page.locator(luma.successPageTitle),
            block: successBlock,
            /** The increment id as a link, which only a signed-in shopper gets. */
            orderLink: page.locator(luma.successOrderNumber),

            /**
             * The increment id on the success page, or '' when there is none.
             *
             * Matched as a pattern rather than through a selector:
             * success.phtml wraps the id in a.order-number only when the
             * viewer can open the order, so a guest gets a bare <span>. Digits
             * also keep this locale-independent.
             */
            async incrementId(): Promise<string> {
                return (await successBlock.innerText()).match(/\d{9}/)?.[0] ?? '';
            },
        },

        search: {
            input: page.locator(luma.searchInput),
            resultsCount: page.locator(luma.searchResultsCount),
            noResults: page.locator(luma.searchNoResults),
            results: listing.locator(luma.productItem),

            /**
             * Types a term into the header's quick search and submits it.
             *
             * By keyboard, not by clicking the button, and that is a measured
             * decision rather than a preference. Magento_Search's form-mini
             * widget runs a debounced 'input' handler about 400ms after
             * typing stops, which sets submitBtn.disabled = true; the
             * re-enable alongside it does not stick, so from then on the
             * button is dead. Measured against this store, with the button
             * already disabled: Enter submits, a click does not, and not even
             * a forced click does. Enter works whether the widget has settled
             * or not, so it is the only submission a spec can rely on.
             */
            async submit(term: string): Promise<void> {
                const input = page.locator(luma.searchInput);
                await input.fill(term);
                await input.press('Enter');
            },

            /** The results page for a term, by url, without the form. */
            async openResultsFor(term: string): Promise<void> {
                await page.goto(`/catalogsearch/result/?q=${encodeURIComponent(term)}`);
            },
        },
    };
}
