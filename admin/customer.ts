import { type Page } from '@playwright/test';
import { type Person } from '../data';
import { firstSaveTimeout } from './catalog';
import { adminUrl } from './support';

/**
 * The admin's customer grid and customer form. Acts and waits; the spec
 * asserts.
 */

const customerSelectors = {
    gridBodyClass: /customer-index-index/,
    // Not customer-index-new. The new-customer form is rendered by the edit
    // action, so a new customer and an existing one share a body class, and
    // the spec identifies the form by its title and its fields instead.
    formBodyClass: /customer-index-edit/,
    addCustomer: '#add',
    firstName: "input[name='customer[firstname]']",
    lastName: "input[name='customer[lastname]']",
    email: "input[name='customer[email]']",
    // The saved customer's form opens on Customer View, a read-only summary.
    // The fields are under Account Information, which is a separate tab and a
    // separate render -- the new-customer form shows them without a click, a
    // saved one does not.
    accountTab: '#tab_customer',
    group: "select[name='customer[group_id]']",
    website: "select[name='customer[website_id]']",
    // Save and Continue Edit rather than Save Customer: Save redirects to the
    // grid, and the grid is the one place a new customer will not be (see
    // create-customer.spec.ts). Save and Continue lands on the persisted
    // entity, which is where a read-back has to happen.
    save: "button[title='Save and Continue Edit']",
    saved: '.page-content .message-success',
    anyMessage: '.page-content .message-success, .page-content .message-error',
};

export function customerForm(page: Page) {
    const s = customerSelectors;

    return {
        gridBodyClass: s.gridBodyClass,
        formBodyClass: s.formBodyClass,
        /** The customer grid's UI component, for adminGrid(). */
        gridComponent: 'customer_listing',
        firstName: page.locator(s.firstName),
        lastName: page.locator(s.lastName),
        email: page.locator(s.email),
        group: page.locator(s.group),
        website: page.locator(s.website),
        savedMessage: page.locator(s.saved),

        async openGrid(): Promise<void> {
            await page.goto(adminUrl('customer/index/index'));
        },

        async addNew(): Promise<void> {
            await page.locator(s.addCustomer).click();
        },

        /** Types the name and email, leaving the website and group at their defaults. */
        async fill(customer: Person): Promise<void> {
            await page.locator(s.firstName).fill(customer.firstName);
            await page.locator(s.lastName).fill(customer.lastName);
            await page.locator(s.email).fill(customer.email);
        },

        /** Save and Continue Edit, then waits for either message. */
        async save(): Promise<void> {
            await page.locator(s.save).click();
            await page.locator(s.anyMessage).first().waitFor({ timeout: firstSaveTimeout });
        },

        /** The saved form's Account Information tab, where the fields are. */
        async openAccountInformation(): Promise<void> {
            await page.locator(s.accountTab).click();
        },
    };
}
