import { expect, test } from '../fixtures';
import { newAdminCustomer } from '../data';
import { account } from '../storefront/account';
import { asShopper } from '../storefront/support';
import { customerForm } from './customer';
import { adminGrid, adminPage } from './support';

/**
 * Creating a customer exercises a write path the product and category specs
 * do not touch: a different entity type, a different form, the website and
 * group assignment, and the customer repository that the storefront reads
 * through on every registration and login.
 *
 * It also documents the one grid in the admin that a save does not update.
 * Magento\Customer\Model\Customer::reindex() is a no-op when the customer_grid
 * indexer is scheduled, which it is by default and which it stays by default:
 *
 *     public function reindex()
 *     {
 *         if (!$this->getIndexer()->isScheduled()) {
 *             $this->getIndexer()->reindexRow($this->getId());
 *         }
 *     }
 *
 * So on a store without cron running -- every CI store, including this gate's
 * -- a customer saved in the admin is absent from the customer grid until
 * something indexes it. This spec therefore asserts persistence from the edit
 * form and from the storefront, and never from the grid. An assertion on the
 * grid would be red against a correctly working store, which is the worst
 * kind of test to put in front of someone deciding whether to ship.
 */

test.describe('Creating a customer in the admin', () => {
    test.setTimeout(300_000);

    test('@admin creates a customer the storefront knows about', async ({ page }) => {
        const { body, pageTitle } = adminPage(page);
        const form = customerForm(page);
        const customer = newAdminCustomer();

        await test.step('the customer grid renders', async () => {
            await form.openGrid();

            await expect(body).toHaveClass(form.gridBodyClass);
            await expect(pageTitle).toContainText('Customers');

            // A second UI component listing, which is most of the point of
            // asserting it at all: product_listing working says little about
            // whether customer_listing's own columns and data provider do.
            // No assertion on the row count -- the fixture profile creates no
            // customers, so an empty grid here is correct.
            const grid = adminGrid(page, form.gridComponent);
            await grid.ready();
            expect(await grid.columnIndex('Email')).toBeGreaterThanOrEqual(0);
        });

        await test.step('the admin offers a new customer form', async () => {
            await form.addNew();

            await expect(body).toHaveClass(form.formBodyClass);
            await expect(pageTitle).toContainText('New Customer');
            await expect(form.firstName).toBeVisible();
            await expect(form.lastName).toBeVisible();
            await expect(form.email).toBeVisible();

            // Left at their defaults, but asserted to have one. These two
            // selects are populated by the form's data provider, and an empty
            // website select is a bootstrapped form that nonetheless cannot
            // save -- a failure that otherwise surfaces as an unhelpful
            // validation error further down.
            await expect(form.website).not.toHaveValue('');
            await expect(form.group).not.toHaveValue('');
        });

        await test.step('saving the customer reports success', async () => {
            await form.fill(customer);
            await form.save();

            await expect(form.savedMessage).toContainText('You saved the customer.');
            await expect(page).toHaveURL(/customer\/index\/edit\/id\/\d+/);

            // What the store holds, read off the form it redirected to.
            await form.openAccountInformation();
            await expect(form.email).toHaveValue(customer.email);
            await expect(form.firstName).toHaveValue(customer.firstName);
        });

        await test.step('the storefront knows the account exists', async () => {
            // The loop closure, and the reason this spec does not end at the
            // admin: registering the same address on the storefront has to be
            // refused. That answer comes from the customer repository looking
            // the address up within the website the admin form assigned, so a
            // customer saved to the wrong website -- or not committed at all
            // -- registers happily here and the spec goes red.
            //
            // As a visitor, not as the signed-in administrator this spec has
            // been so far. See asShopper(). Clearing the cookies means
            // form-key-provider.js has to mint a key again, so the submit is
            // in the race awaitFormKey describes -- and this is the spec that
            // first hit it. register() waits for it.
            await asShopper(page);
            const shopper = account(page);
            await shopper.register(customer);

            await expect(shopper.errorMessage).toContainText('There is already an account with this email address');
        });
    });
});
