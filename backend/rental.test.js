const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const mockDir = fs.mkdtempSync(path.join(__dirname, 'twinsix-'));

jest.mock('./src/config', () => {
  const { PrismaClient } = require('@prisma/client');
  return {
    config: { jwtSecret: 'test', jwtRefreshSecret: 'test-refresh', frontendUrl: 'http://localhost:3000' },
    prisma: new PrismaClient({ datasourceUrl: 'file:' + mockDir + '/test.db' }),
  };
});

const { prisma } = require('./src/config');
const app = require('./src/index').default;
const { generateTokens } = require('./src/utils/jwt');
const root = process.cwd();
let server;
let base;
const tokens = {};

beforeAll(async () => {
  const schema = fs.readFileSync('prisma/schema.prisma', 'utf8');
  const file = path.join(mockDir, 'schema.prisma');
  fs.writeFileSync(file, schema.replace('file:./dev.db', 'file:./test.db'));
  fs.writeFileSync(path.join(mockDir, 'test.db'), '');
  execFileSync(process.execPath, [require.resolve('prisma'), 'db', 'push', '--skip-generate', '--schema', file]);
  process.chdir(mockDir);
  for (const id of ['buyer', 'other', 'shop', 'second', 'admin']) {
    const vendor = ['shop', 'second'].includes(id);
    const role = vendor ? 'VENDOR' : id === 'admin' ? 'ADMIN' : 'CUSTOMER';
    const email = id + '@gmail.com';
    await prisma.user.create({ data: {
      id, email, role, name: id, first_name: id, last_name: id, password_hash: 'fixture',
      vendor_profile: vendor ? { create: {
        id, company_name: id, gst_no: id, product_category: 'Gear',
      } } : undefined,
    } });
    tokens[id] = generateTokens({ userId: id, email, role }).accessToken;
  }
  for (const id of ['camera', 'draft', 'bike']) {
    await prisma.product.create({ data: {
      id, name: id, description: id, vendor_id: id === 'bike' ? 'second' : 'shop',
      sales_price: 100, security_deposit_amount: 50, is_published: id !== 'draft',
    } });
  }
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api/v1';
}, 30000);

afterAll(async () => {
  server?.close();
  await prisma.$disconnect();
  process.chdir(root);
  fs.rmSync(mockDir, { recursive: true, force: true });
});

async function request(user, url, method = 'GET', body, status = 200) {
  const response = await fetch(base + url, {
    method, headers: {
      'Content-Type': 'application/json',
      ...(user && { Authorization: 'Bearer ' + tokens[user] }),
    },
    body: JSON.stringify(body),
  });
  const result = await response.text();
  if (response.status !== status) throw new Error(url + ' ' + response.status + ' ' + result.slice(0, 200));
  if (result.startsWith('%PDF')) return result;
  return JSON.parse(result).data;
}

const rental = {
  customerId: 'other', scheduledPickupAt: '2030-01-01', scheduledReturnAt: '2030-01-03',
  items: [{ productId: 'camera', lineTotal: 1, unitPrice: 1 }],
};

test('public catalog excludes drafts and admin can publish', async () => {
  expect(await request(null, '/products')).toHaveLength(2);
  await request(null, '/products/draft', 'GET', undefined, 404);
  await request('admin', '/products/draft/publish', 'PATCH', { isPublished: true });
  expect((await request(null, '/products/draft')).is_published).toBe(true);
});

test('invalid schedules and mixed vendors fail', async () => {
  await request('buyer', '/orders', 'POST', { ...rental, scheduledReturnAt: '2029-01-01' }, 400);
  await request('buyer', '/orders', 'POST', { ...rental, items: [...rental.items, { productId: 'bike' }] }, 400);
});

test('checkout, ownership, invoice, stock and damage settlement', async () => {
  await prisma.coupon.create({ data: {
    code: 'SAVE', discount_value: 10, valid_from: new Date(0), valid_to: new Date('2099-01-01'),
  } });
  const order = await request('buyer', '/orders', 'POST', { ...rental, couponCode: 'SAVE' }, 201);
  expect(order.customer_id).toBe('buyer');
  expect(order.total_amount).toBe(230);
  const url = '/orders/' + order.id;
  await request('other', url, 'GET', undefined, 404);
  await request('second', url + '/pickup', 'PATCH', {}, 404);
  await request('buyer', url + '/confirm', 'PATCH', {});
  const invoice = await request('buyer', url + '/create-invoice', 'POST', {}, 201);
  const download = url + '/invoices/' + invoice.id;
  await request('other', download, 'GET', undefined, 404);
  expect(await request('buyer', download)).toMatch(/^%PDF/);
  await request('shop', url + '/return', 'PATCH', {}, 400);
  await request('buyer', url + '/request-return', 'PATCH', {}, 400);
  await request('shop', url + '/pickup', 'PATCH', {});
  expect((await request(null, '/products/camera')).stock_qty).toBe(0);
  await request('other', url + '/request-return', 'PATCH', {}, 404);
  await request('shop', url + '/request-return', 'PATCH', {}, 403);
  const first = await request('buyer', url + '/request-return', 'PATCH', {});
  expect(await request('buyer', url + '/request-return', 'PATCH', {})).toEqual(first);
  const active = await request('shop', url);
  expect(active.state).toBe('PICKED_UP');
  expect(active.pickup_return_logs.filter(log => log.type === 'RETURN_REQUESTED')).toHaveLength(1);
  expect((await request(null, '/products/camera')).stock_qty).toBe(0);
  const result = await request('shop', url + '/return', 'PATCH', { conditionPass: false, damageFee: 15 });
  expect(result.payments).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'RENTAL', amount: 180 }),
    expect.objectContaining({ status: 'PARTIALLY_REFUNDED', amount: 35 }),
  ]));
  await request('shop', url + '/return', 'PATCH', {}, 400);
  expect((await request(null, '/products/camera')).stock_qty).toBe(1);
});

test('checkout returns confirmed order and invoice together', async () => {
  const payload = { ...rental, checkout: true, items: [{ productId: 'bike' }] };
  await request('buyer', '/orders', 'POST', { ...payload, expectedTotal: 1 }, 400);
  const order = await request('buyer', '/orders', 'POST', { ...payload, expectedTotal: 250 }, 201);
  expect(order.state).toBe('SALES_ORDER');
  expect(order.invoices).toHaveLength(1);
  expect(await prisma.order.count({ where: { vendor_id: 'second' } })).toBe(1);
});

test('reset link expires on first use', async () => {
  process.env.RESEND_API_KEY = 'test';
  process.env.RESET_FROM_EMAIL = 'test@example.org';
  const { AuthService } = require('./src/services/auth.service');
  const auth = new AuthService();
  const send = jest.spyOn(global, 'fetch').mockResolvedValueOnce({ ok: true });
  try {
    await auth.resetPassword('other@gmail.com');
    const link = new URL(JSON.parse(send.mock.calls[0][1].body).text.split(' ').pop());
    const token = new URLSearchParams(link.hash.slice(1)).get('token');
    await auth.resetPassword('other@gmail.com', token, 'Example123!');
    await expect(auth.resetPassword('other@gmail.com', token, 'Example123!')).rejects.toThrow('expired');
  } finally {
    send.mockRestore();
  }
});

test('Google verifies the configured audience and isolates existing accounts', async () => {
  const { OAuth2Client } = require('google-auth-library');
  const verify = jest.spyOn(OAuth2Client.prototype, 'verifyIdToken');
  const previous = process.env.GOOGLE_CLIENT_ID;
  process.env.GOOGLE_CLIENT_ID = 'example.apps.googleusercontent.com';
  const profile = { sub: '123', email: 'new@gmail.com', email_verified: true };
  const login = (status = 200) => request(null, '/auth/google', 'POST', { credential: 'fixture' }, status);
  try {
    verify.mockRejectedValueOnce(new Error('invalid')).mockResolvedValue({ getPayload: () => profile });
    await login(400);
    const first = await login();
    expect(verify).toHaveBeenCalledWith({ audience: process.env.GOOGLE_CLIENT_ID, idToken: 'fixture' });
    expect(first.user.role).toBe('CUSTOMER');
    expect(first.accessToken).toBeTruthy();
    expect((await login()).user.id).toBe(first.user.id);
    await prisma.user.update({ where: { id: first.user.id }, data: { is_active: false } });
    await login(400);
    profile.sub = '456';
    profile.email = 'admin@gmail.com';
    await login(409);
    profile.email_verified = false;
    await login(400);
  } finally {
    verify.mockRestore();
    if (previous) process.env.GOOGLE_CLIENT_ID = previous;
    else delete process.env.GOOGLE_CLIENT_ID;
  }
});
