import { createHmac, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { prisma } from '../config';
import { OrderService } from './order.service';

export function paymentMode() {
  const { RAZORPAY_KEY_ID: key, RAZORPAY_KEY_SECRET: secret } = process.env;
  if (!key && !secret) return 'demo';
  return key?.startsWith('rzp_test_') && secret ? 'razorpay-test' : 'unavailable';
}

export const checkoutSchema = z.object({
  items: z.array(z.object({ product_id: z.string().min(1), quantity: z.number().int().positive() })).min(1).max(50),
  scheduled_pickup_at: z.string().date(),
  scheduled_return_at: z.string().date(),
  pickup_type: z.enum(['STORE', 'DELIVERY']),
  couponCode: z.string().max(64).nullish(),
  expectedTotal: z.number().finite().positive(),
});

const proofSchema = z.object({
  intent: z.string().max(24000),
  razorpay_payment_id: z.string().regex(/^pay_[a-zA-Z0-9]+$/),
  razorpay_order_id: z.string().regex(/^order_[a-zA-Z0-9]+$/),
  razorpay_signature: z.string().regex(/^[a-f0-9]{64}$/),
});

async function gateway(path: string, body?: object) {
  const credentials = process.env.RAZORPAY_KEY_ID + ':' + process.env.RAZORPAY_KEY_SECRET;
  const response = await fetch('https://api.razorpay.com/v1/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: 'Basic ' + Buffer.from(credentials).toString('base64'),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error('Gateway request failed');
  return response.json();
}

export async function startPayment(customer: string, body: unknown) {
  const cart = checkoutSchema.parse(body);
  const quote = await new OrderService().quote(customer, cart);
  const amount = Math.round(quote.totalAmount * 100);
  if (amount < 100) throw new Error('Minimum test payment is INR 1');
  const order = await gateway('orders', { amount, currency: 'INR' });
  if (!/^order_[a-zA-Z0-9]+$/.test(order.id) || order.amount !== amount || order.currency !== 'INR') {
    throw new Error('Invalid gateway order');
  }
  // Use a separate signing context from application access tokens.
  const intent = jwt.sign({ cart, orderId: order.id, amount }, process.env.RAZORPAY_KEY_SECRET!, {
    audience: 'rental-checkout', subject: customer, expiresIn: '1h',
  });
  return { key: process.env.RAZORPAY_KEY_ID, orderId: order.id, amount, intent };
}

export async function finishPayment(customer: string, body: unknown) {
  const proof = proofSchema.parse(body);
  const secret = process.env.RAZORPAY_KEY_SECRET!;
  const intent = jwt.verify(proof.intent, secret, {
    algorithms: ['HS256'], audience: 'rental-checkout', subject: customer,
  }) as jwt.JwtPayload;
  const cart = checkoutSchema.parse(intent.cart);
  const orderId = intent.orderId;
  const id = proof.razorpay_payment_id;
  const signature = createHmac('sha256', secret).update(orderId + '|' + id).digest();
  if (proof.razorpay_order_id !== orderId || !timingSafeEqual(signature, Buffer.from(proof.razorpay_signature, 'hex'))) {
    throw new Error('Invalid signature');
  }
  const payment = await gateway('payments/' + id);
  if (payment.id !== id || payment.order_id !== orderId || payment.status !== 'captured' ||
      payment.currency !== 'INR' || payment.amount !== intent.amount || payment.amount_refunded > 0) {
    throw new Error('Payment not captured');
  }

  // The provider order ID is unique, so a repeated callback cannot book twice.
  return prisma.$transaction(async tx => {
    const service = new OrderService(tx);
    const existing = await tx.order.findUnique({ where: { id: orderId } });
    if (existing) {
      if (existing.customer_id !== customer) throw new Error('Invalid order');
      return service.getOrderById(orderId);
    }
    await service.createOrder(customer, cart, { id, orderId });
    await service.confirmOrder(orderId);
    await service.createInvoice(orderId);
    return service.getOrderById(orderId);
  }, { isolationLevel: 'Serializable', timeout: 15000 });
}
