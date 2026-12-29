/**
 * Test data: the people and the address the specs put into a store.
 *
 * Everything that has to be unique is made by a function, and a spec calls it
 * inside the test body, so each attempt -- retries included -- gets its own.
 * A retry that reused the first attempt's email would find the first
 * attempt's account, or its order confirmation, and pass or fail on that.
 *
 * Date.now() alone is not unique enough: two workers can start a test in the
 * same millisecond. The random suffix is what makes the stamp safe under
 * `--workers`.
 */
export function uniqueStamp(): string {
    return `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * The password every spec here registers with.
 *
 * Magento wants 8 characters and 3 of the 4 character classes
 * (customer/password/minimum_password_length,
 * required_character_classes_number, both read from the shipped config). This
 * one has all four, so a store that tightened the policy by one notch still
 * accepts it.
 */
export const customerPassword = 'Mage0s-E2E-pass1';

/** A shopper nothing else in the store has seen, name and address apart. */
export function newShopper() {
    const stamp = uniqueStamp();

    return {
        firstName: 'Mage-OS',
        lastName: `Shopper ${stamp}`,
        email: `mageos-e2e-shopper-${stamp}@example.test`,
    };
}

/**
 * A guest at checkout. The confirmation email is found by this address, which
 * is why it has to be new for every attempt.
 */
export function newGuest() {
    return {
        firstName: 'Mage',
        lastName: 'Tester',
        email: `mageos-e2e-guest-${uniqueStamp()}@example.test`,
    };
}

/**
 * An email address no account has, for a sign-in that must be refused.
 *
 * New for every attempt, so the failure is counted against a login name
 * nobody will ever use again: the storefront CAPTCHA arms after three failures
 * per login name, and the count outlives the run.
 */
export function unknownEmail(): string {
    return `mageos-e2e-nobody-${uniqueStamp()}@example.test`;
}

/** The customer an admin creates an order for, as a new account. */
export function newOrderCustomer() {
    const stamp = uniqueStamp();

    return {
        firstName: 'Mage-OS',
        lastName: `Order ${stamp}`,
        email: `mageos-e2e-order-${stamp}@example.test`,
    };
}

/**
 * One postal address, shared by every spec that needs one, storefront and
 * admin alike.
 *
 * Texas and the US because the store installs en_US with the US as its single
 * allowed country; overridable because a gate run against a store configured
 * for somewhere else should be a matter of two variables, not a patch.
 */
export const shopperAddress = {
    street: '1 Open Source Way',
    city: 'Austin',
    regionId: process.env.E2E_REGION_ID ?? '57', // Texas
    region: 'Texas',
    postcode: '78701',
    telephone: '5125550123',
    countryId: process.env.E2E_COUNTRY_ID ?? 'US',
};

/**
 * A simple product for the admin to create. The sku and url key are unique to
 * the attempt: the first attempt may well have saved its product before
 * failing, and "The value of attribute SKU must be unique" on the retry would
 * bury the failure that mattered.
 */
export function newProduct() {
    const stamp = uniqueStamp();

    return {
        name: `Mage-OS E2E Product ${stamp}`,
        sku: `mageos-e2e-${stamp}`,
        price: '42.00',
        quantity: '100',
        urlKey: `mageos-e2e-product-${stamp}`,
    };
}

/**
 * A category for the admin to create. Unique per attempt so a retry cannot
 * collide with the url key its own first attempt saved, and report "the url
 * key already exists" instead of whatever actually went wrong.
 */
export function newCategory() {
    const stamp = uniqueStamp();

    return {
        name: `Mage-OS E2E Category ${stamp}`,
        urlKey: `mageos-e2e-category-${stamp}`,
    };
}

/** A customer the admin creates, which the storefront then has to know about. */
export function newAdminCustomer() {
    const stamp = uniqueStamp();

    return {
        firstName: 'Mage-OS',
        lastName: `E2E ${stamp}`,
        email: `mageos-e2e-${stamp}@example.test`,
    };
}

/** A coupon code nobody has issued yet: a retry must not find the first attempt's. */
export function newCouponCode(): string {
    return `MAGEOS-E2E-${uniqueStamp()}`;
}

export type Person = { firstName: string; lastName: string; email: string };
export type Address = typeof shopperAddress;
