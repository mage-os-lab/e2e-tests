import { type APIRequestContext, type APIResponse, expect } from '@playwright/test';
import { admin } from './support';

/**
 * The store's REST API, as an integration uses it: an admin bearer token,
 * then plain requests. Each call returns the response as it came; what it
 * should have said is the spec's business.
 */

/** An admin bearer token, the way an integration gets one. */
async function adminToken(request: APIRequestContext): Promise<string> {
    const response = await request.post('/rest/V1/integration/admin/token', {
        data: { username: admin.user, password: admin.password },
    });
    // A precondition, not an outcome: nothing below means anything without a
    // token, and this says why rather than failing on the next 401.
    expect(response.status(), `the admin token endpoint should accept the admin: ${await response.text()}`).toBe(200);

    return (await response.json()) as string;
}

export async function adminApi(request: APIRequestContext) {
    const headers = { Authorization: `Bearer ${await adminToken(request)}` };

    return {
        async createSalesRule(rule: Record<string, unknown>): Promise<APIResponse> {
            return request.post('/rest/V1/salesRules', { headers, data: { rule } });
        },

        async getSalesRule(id: number): Promise<APIResponse> {
            return request.get(`/rest/V1/salesRules/${id}`, { headers });
        },

        async createCoupon(coupon: Record<string, unknown>): Promise<APIResponse> {
            return request.post('/rest/V1/coupons', { headers, data: { coupon } });
        },
    };
}
