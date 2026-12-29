import { expect, test } from '../fixtures';
import { newShopper, unknownEmail } from '../data';
import { account } from './account';
import { shop } from './shop';

/**
 * The storefront half of having customers: register, sign out, sign back in.
 *
 * admin/create-customer.spec.ts creates a customer in the admin and proves the
 * storefront knows about it by being refused a second account for the same
 * address. This is the other direction -- an account the shopper creates -- and
 * it covers what that one cannot: the registration form's own validation, the
 * session the registration opens, the sign-out that closes it and the sign-in
 * that opens it again. Four separate pieces of Magento_Customer, none of them
 * exercised by anything else in this suite.
 *
 * Three things about the store this spec relies on, each read from the shipped
 * configuration rather than assumed:
 *
 * - A password needs 8 characters and 3 of the 4 character classes. See
 *   customerPassword in data.ts.
 * - Registration signs the customer in. CreatePost calls
 *   setCustomerDataAsLoggedIn unless customer/create_account/confirm is set,
 *   and it is 0. So the login page is only reachable after signing out --
 *   visiting it while signed in redirects to the dashboard, where the only
 *   password field left in the DOM is the authentication popup's hidden copy.
 *   That looks exactly like a hung page. See luma.ts.
 * - The storefront CAPTCHA is on (customer/captcha/enable = 1) for
 *   user_login and user_forgotpassword, in after_fail mode, after 3 failures
 *   *per login name*. The refusal test below signs in as an address that is
 *   new for every attempt (unknownEmail in data.ts), so it can never be the
 *   third failure for anything.
 *   Registration has no CAPTCHA: user_create is in always_for but not in
 *   customer/captcha/forms.
 */

test.describe('Storefront customer account', () => {
    test('creates an account and signs back into it', { tag: ['@customer'] }, async ({ page }) => {
        const { body, pageTitle } = shop(page);
        const shopper = account(page);
        const customer = newShopper();

        await test.step('the registration form accepts a new account', async () => {
            await shopper.register(customer);
        });

        await test.step('registering signs the customer in', async () => {
            await expect(shopper.successMessage).toContainText('Thank you for registering with');
            await expect(page).toHaveURL(/\/customer\/account\/?$/);
            await expect(body).toHaveClass(/customer-account-index/);

            // The dashboard's Contact Information box, which the server
            // renders from the saved entity -- so this is the registration
            // read back out of the database, not out of the form.
            await expect(shopper.information).toContainText(customer.email);
            await expect(shopper.information).toContainText(customer.lastName);
        });

        await test.step('signing out ends the session', async () => {
            // The link is in the DOM four times and every copy is hidden
            // until the header's switch is clicked. The switch being there is
            // therefore part of the assertion: a header that never renders
            // its customer menu is a broken header.
            await expect(shopper.welcomeToggle, 'the header should greet a signed-in customer').toBeVisible();
            await shopper.signOut();

            await expect(page).toHaveURL(/\/customer\/account\/logoutSuccess/);
            await expect(body).toHaveClass(/customer-account-logoutsuccess/);
            await expect(pageTitle).toContainText('You are signed out');
        });

        await test.step('the account signs back in', async () => {
            await shopper.openSignIn();

            await expect(body).toHaveClass(/customer-account-login/);
            // Scoped to .login-container: there is a second, hidden copy of
            // every field on this page. An unscoped selector finds it.
            await expect(shopper.loginForm).toBeVisible();

            await shopper.signIn(customer.email);

            await expect(page).toHaveURL(/\/customer\/account\/?$/);
            await expect(body).toHaveClass(/customer-account-index/);
            await expect(shopper.information).toContainText(customer.email);
        });
    });

    test('refuses a credential that is not an account', { tag: ['@customer'] }, async ({ page }) => {
        const { body } = shop(page);
        const shopper = account(page);

        await shopper.openSignIn();
        await expect(body).toHaveClass(/customer-account-login/);

        await shopper.signIn(unknownEmail(), 'not-the-password-1A');

        // Magento deliberately says the same thing for a wrong password and
        // an address that has no account, so this asserts the refusal and not
        // which of the two reasons it was.
        await expect(shopper.errorMessage).toContainText(
            'The account sign-in was incorrect or your account is disabled temporarily',
        );
        await expect(body).toHaveClass(/customer-account-login/);
    });
});
