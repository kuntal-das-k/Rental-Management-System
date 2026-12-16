import { api } from './client';

interface PaymentProof {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

type Checkout = new (options: {
  key: string;
  amount: number;
  currency: string;
  order_id: string;
  name: string;
  description: string;
  handler: (proof: PaymentProof) => void;
  modal: { ondismiss: () => void };
}) => { open(): void };

declare global {
  interface Window { Razorpay?: Checkout }
}

async function loadCheckout() {
  if (!window.Razorpay) {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('Payment form unavailable. Try again.'));
      document.head.appendChild(script);
    });
  }
  if (!window.Razorpay) throw new Error('Unable to load Razorpay.');
  return window.Razorpay;
}

export async function testCheckout(cart: object, userId: string) {
  const storageKey = 'twinsix-proof-' + userId;
  const cached = sessionStorage.getItem(storageKey);
  let pending = cached ? JSON.parse(cached) : null;
  if (pending && pending.until < Date.now()) pending = null;
  if (pending && pending.cart !== JSON.stringify(cart)) {
    throw new Error('A previous test payment needs verification. Restore that cart or check My Orders.');
  }
  if (!pending) {
    const Razorpay = await loadCheckout();
    const { data: { data } } = await api.post('/payments/start', cart);
    const proof = await new Promise<PaymentProof>((resolve, reject) => {
      const form = new Razorpay({
        key: data.key, amount: data.amount, currency: 'INR', order_id: data.orderId,
        name: 'TwinSix Rentals', description: 'Test rental and deposit',
        handler: resolve,
        modal: { ondismiss: () => reject(new Error('Checkout closed. Your cart is saved.')) },
      });
      form.open();
    });
    pending = {
      cart: JSON.stringify(cart), until: Date.now() + 3600000,
      proof: { ...proof, intent: data.intent },
    };
    sessionStorage.setItem(storageKey, JSON.stringify(pending));
  }
  const result = await api.post('/payments/verify', pending.proof);
  sessionStorage.removeItem(storageKey);
  return result.data.data;
}
