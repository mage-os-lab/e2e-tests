import { expect, test } from '../fixtures';
import { shop } from './shop';

// A 200 proves very little on its own: the admin login page, a CMS no-route
// page and a Magento error page all answer 200 and all carry a header, a
// footer and a title. Every assertion below is here because it fails on
// something a storefront check should not accept.
test.describe('Storefront smoke test', () => {
    test('serves the Luma homepage with its static content deployed', { tag: ['@smoke', '@cold'] }, async ({ page }) => {
        const { body, layout } = shop(page);
        const response = await page.goto('/');

        await test.step('the homepage responds 200', async () => {
            expect(response?.status(), 'the homepage should respond 200').toBe(200);
        });

        await test.step('the response is the storefront homepage, not some other 200', async () => {
            // Luma puts the resolved route in the body class, which is the
            // cheapest way to tell the homepage apart from /admin or a 404.
            await expect(body).toHaveClass(/cms-index-index/);
            await expect(layout.minicart).toBeAttached();
        });

        await test.step('static content is deployed', async () => {
            await expect(layout.stylesheets.first()).toBeAttached();

            // A stylesheet that 404s is still a link element, so ask the
            // browser whether any of them parsed into rules. Without this the
            // test passes against a store whose pub/static is empty.
            expect(await layout.parsedCssRuleCount(), 'at least one stylesheet should have loaded').toBeGreaterThan(0);
        });
    });
});
