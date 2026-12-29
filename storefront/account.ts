import { type Page } from '@playwright/test';
import { type Address, customerPassword, type Person, shopperAddress } from '../data';
import { luma } from './luma';
import { awaitCustomerData, awaitFormKey, fillAddressFields, registerCustomer } from './support';

/**
 * A shopper's account: registration, signing in and out, the address book and
 * the orders it keeps.
 *
 * As in shop.ts, these act and wait and assert nothing about the outcome.
 */
export function account(page: Page) {
    const addressForm = page.locator(luma.addressForm);

    return {
        successMessage: page.locator(luma.successMessage),
        errorMessage: page.locator(luma.errorMessage),
        /** The dashboard's Contact Information box. */
        information: page.locator(luma.accountInformation).first(),

        /** See registerCustomer: registering signs the customer in. */
        async register(customer: Person): Promise<void> {
            await registerCustomer(page, customer);
        },

        /**
         * The header's customer menu switch. Every copy of the sign-out link
         * is hidden until it is clicked.
         */
        welcomeToggle: page.locator(luma.customerWelcomeToggle).first(),
        signOutLink: page.locator(luma.signOut).first(),

        /** Opens the header's customer menu and follows its sign-out link. */
        async signOut(): Promise<void> {
            await page.locator(luma.customerWelcomeToggle).first().click();
            await page.locator(luma.signOut).first().click();
        },

        /** The sign-in form, scoped to the one copy of it that is not the popup's. */
        loginForm: page.locator(luma.loginContainer),

        async openSignIn(): Promise<void> {
            await page.goto('/customer/account/login/');
        },

        /**
         * Fills and submits the sign-in form, once customer-data can take the
         * submit (see awaitCustomerData). The password defaults to the
         * suite's.
         */
        async signIn(email: string, password: string = customerPassword): Promise<void> {
            await page.fill(luma.loginEmail, email);
            await page.fill(luma.loginPassword, password);
            await awaitCustomerData(page);
            await page.locator(luma.loginSubmit).click();
        },

        addressBook: {
            form: addressForm,
            firstName: addressForm.locator(luma.registerFirstName),
            lastName: addressForm.locator(luma.registerLastName),
            /** Where a customer's first saved address shows up. */
            defaultBilling: page.locator(luma.defaultBillingAddress),

            async openNew(): Promise<void> {
                await page.goto('/customer/address/new/');
            },

            /**
             * Fills the address and saves it, leaving the name the form was
             * prefilled with: that prefill is worth asserting, not
             * overwriting.
             */
            async save(address: Address = shopperAddress): Promise<void> {
                await fillAddressFields(addressForm, address);
                await awaitFormKey(page);
                await page.locator(luma.addressSubmit).click();
            },
        },

        orders: {
            rows: page.locator(luma.orderHistoryRow),

            /** One row of My Orders and the cells a spec reads. */
            row(index: number) {
                const row = page.locator(luma.orderHistoryRow).nth(index);
                return {
                    id: row.locator(luma.orderHistoryId),
                    status: row.locator(luma.orderHistoryStatus),
                    async open(): Promise<void> {
                        await row.locator(luma.orderHistoryView).click();
                    },
                };
            },

            async openHistory(): Promise<void> {
                await page.goto('/sales/order/history/');
            },
        },

        /** An order's own page, as the account renders it. */
        order: {
            status: page.locator(luma.orderStatus),
            itemNames: page.locator(luma.orderItemName),
            itemSkus: page.locator(luma.orderItemSku),
            itemOptions: page.locator(luma.orderItemOptions),
        },
    };
}
