import { type Page } from '@playwright/test';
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

    return {
        /** The body element, whose class names the page Magento rendered. */
        body,

        catalog: {
            navCategories: page.locator(luma.navCategory),
            productItems: page.locator(luma.productItem),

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
            addToCartButton: page.locator(luma.addToCart),
            addedMessage: page.locator(luma.cartSuccess),
            minicartCounter: page.locator(luma.minicartCounter),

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
            itemNames: page.locator(luma.cartItemName),
            proceedToCheckoutButton: page.locator(luma.proceedToCheckout),

            async open(): Promise<void> {
                await page.goto('/checkout/cart/');
            },

            async proceedToCheckout(): Promise<void> {
                await page.locator(luma.proceedToCheckout).click();
            },
        },

        checkout: {
            email: page.locator(luma.checkoutEmail),
            flatRate: page.locator(luma.shippingMethod),
            paymentSection: page.locator(luma.paymentSection),
            checkMoneyOrder: page.locator(luma.checkMoneyOrder),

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
    };
}
