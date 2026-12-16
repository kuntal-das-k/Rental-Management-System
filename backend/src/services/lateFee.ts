import type { OrderRepository } from '../repositories/order.repository';

type Rental = NonNullable<Awaited<ReturnType<OrderRepository['findById']>>>;

export function lateFee(order: Pick<Rental, 'scheduled_return_at' | 'order_items'>, now: Date) {
  const days = Math.ceil((now.getTime() - order.scheduled_return_at.getTime()) / 86400000);
  for (const { product } of order.order_items) {
    const rate = product.late_fee_rules[0]?.rate ?? product.late_fee_per_unit;
    if (rate != null) return Math.max(0, days) * rate;
  }
  return Math.max(0, days) * 25;
}
