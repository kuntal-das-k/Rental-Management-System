import { OrderRepository } from '../repositories/order.repository';
import { generateInvoicePDF } from '../utils/pdf';
import { prisma } from '../config';

import { Prisma } from '@prisma/client';
import { lateFee } from './lateFee';

export class OrderService {
  private orderRepo: OrderRepository;
  constructor(private db: Prisma.TransactionClient = prisma) {
    this.orderRepo = new OrderRepository(db);
  }

  async getOrders(filters: any) {
    const result = await this.orderRepo.findAll(filters);
    const now = new Date();
    for (const order of result.orders) {
      if (order.state === 'PICKED_UP') order.is_late = order.scheduled_return_at < now;
    }
    return result;
  }

  async getOrderById(id: string) {
    const order = await this.orderRepo.findById(id);
    if (!order) {
      throw new Error('Order not found');
    }
    return order;
  }

  private async checkAvailability(product: { id: string; stock_qty: number }, quantity: number, pickup: Date, due: Date) {
    const reservations = await this.db.orderItem.findMany({
      where: {
        product_id: product.id,
        order: {
          state: 'SALES_ORDER',
          scheduled_pickup_at: { lt: due },
          scheduled_return_at: { gt: pickup },
        },
      },
      select: { quantity: true, order: { select: { scheduled_pickup_at: true, scheduled_return_at: true } } },
    });
    // At equal timestamps a return frees capacity before the next handover.
    const events = reservations.flatMap(item => [
      { time: item.order.scheduled_pickup_at.getTime(), delta: item.quantity },
      { time: item.order.scheduled_return_at.getTime(), delta: -item.quantity },
    ]).sort((a, b) => a.time - b.time || a.delta - b.delta);
    let used = quantity;
    if (used > product.stock_qty) throw new Error('Insufficient stock.');
    for (const event of events) {
      used += event.delta;
      if (used > product.stock_qty) throw new Error('Insufficient availability for these dates.');
    }
  }

  async quote(customerId: string, data: any) {
    const customer = await this.db.user.findFirst({
      where: { id: customerId, role: 'CUSTOMER', is_active: true },
    });
    if (!customerId || !customer) throw new Error('Select an active customer');
    const pickup = new Date(data.scheduled_pickup_at ?? data.scheduledPickupAt);
    const due = new Date(data.scheduled_return_at ?? data.scheduledReturnAt);
    const days = Math.ceil((due.getTime() - pickup.getTime()) / 86400000);
    const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    if (!(days > 0 && days <= 365) || pickup < new Date(today)) {
      throw new Error('Choose a pickup from today onwards and a later return within 365 days.');
    }
    if (!Array.isArray(data.items) || !data.items.length || data.items.length > 50) throw new Error('Choose a product');

    const validItems: Parameters<OrderRepository['create']>[0]['items'] = [];
    let vendorId = '';
    let depositTotal = 0;
    let subtotal = 0;
    for (const item of data.items) {
      const id = item.product_id ?? item.productId;
      const quantity = item.quantity ?? 1;
      if (typeof id !== 'string' || !id) throw new Error('Select a product');
      const product = await this.db.product.findUnique({ where: { id }, include: { vendor: { include: { user: { select: { is_active: true } } } } } });
      if (!product?.is_published || !product.vendor.user.is_active || product.product_type !== 'GOODS') throw new Error('Product unavailable');
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > product.stock_qty) {
        throw new Error('Invalid quantity or insufficient stock');
      }
      if (validItems.some(line => line.product_id === id)) throw new Error('Duplicate product');
      const requested = data.vendor_id || data.vendorId;
      if ((vendorId && vendorId !== product.vendor_id) ||
          (requested && requested !== product.vendor_id && requested !== product.vendor.user_id)) {
        throw new Error('Each order must belong to one vendor');
      }
      await this.checkAvailability(product, quantity, pickup, due);
      vendorId = product.vendor_id;
      const lineTotal = product.sales_price * days * quantity;
      subtotal += lineTotal;
      depositTotal += (product.security_deposit_amount ?? 0) * quantity;
      validItems.push({ product_id: id, quantity, unit_price: product.sales_price, line_total: lineTotal });
    }

    let discount = 0;
    let couponId: string | undefined;
    if (data.couponCode) {
      const now = new Date();
      const coupon = await this.db.coupon.findUnique({ where: { code: data.couponCode.toUpperCase() } });
      if (!coupon || now < coupon.valid_from || now > coupon.valid_to || coupon.times_used >= coupon.usage_limit) {
        throw new Error('Coupon invalid, expired or exhausted');
      }
      discount = coupon.discount_type === 'PERCENT' ? subtotal * coupon.discount_value / 100 : coupon.discount_value;
      couponId = coupon.id;
    }
    const rental = Math.round(Math.max(0, subtotal - discount) * 100) / 100;
    const totalAmount = Math.round((rental + depositTotal) * 100) / 100;
    if (data.expectedTotal !== undefined && data.expectedTotal !== totalAmount) {
      throw new Error('Price changed. Refresh the cart before checking out.');
    }
    if (!Number.isSafeInteger(Math.round(totalAmount * 100)) || totalAmount < 0 || depositTotal < 0) {
      throw new Error('Invalid total');
    }
    return { pickup, due, vendorId, totalAmount, depositTotal, rental, validItems, couponId };
  }

  async createOrder(customerId: string, data: any, payment?: { id: string; orderId: string }) {
    const { pickup, due, vendorId, totalAmount, depositTotal, rental, validItems, couponId } =
      await this.quote(customerId, data);
    if (couponId) {
      await this.db.coupon.update({ where: { id: couponId }, data: { times_used: { increment: 1 } } });
    }
    const order = await this.orderRepo.create({
      id: payment?.orderId,
      customer_id: customerId,
      vendor_id: vendorId,
      scheduled_pickup_at: pickup,
      scheduled_return_at: due,
      pickup_type: data.pickup_type || data.pickupType || 'DELIVERY',
      total_amount: totalAmount,
      items: validItems,
    });

    const paymentMethod = payment ? 'RAZORPAY_TEST' : data.paymentMethod === 'IN_STORE_CASH' ? 'IN_STORE_CASH' : 'DEMO';

    // Record rental fee payment
    await this.orderRepo.createPayment({
      order_id: order.id,
      amount: rental,
      type: 'RENTAL',
      status: 'COMPLETED',
      method: paymentMethod,
      transaction_ref: payment?.id ?? `MOCK_RENTAL_TXN_${Date.now()}`,
    });

    // Explicitly record Security Deposit Held during confirmation
    if (depositTotal > 0) {
      await this.orderRepo.createPayment({
        order_id: order.id,
        amount: depositTotal,
        type: 'DEPOSIT',
        status: 'HELD',
        method: paymentMethod,
        transaction_ref: `DEP_HELD_${Date.now()}`,
      });
    }

    // In-Store Spot Rental: Confirm order, generate PDF invoice, and mark picked up on the spot
    if (data.onTheSpot || data.inStoreRental) {
      await this.confirmOrder(order.id);
      await this.createInvoice(order.id);
      await this.orderRepo.updateStockOnPickupOrReturn(order.id, false);
      await this.orderRepo.addPickupReturnLog({
        order_id: order.id,
        type: 'PICKUP',
        condition_notes: 'In-store rental: Confirmed, payment & security deposit collected, item handed over on the spot.',
      });
      return this.orderRepo.updateState(order.id, 'PICKED_UP');
    }

    return order;
  }

  async sendQuotation(orderId: string) {
    const order = await this.orderRepo.findById(orderId);
    if (!order) throw new Error('Order not found');
    if (order.state !== 'QUOTATION') {
      throw new Error(`Cannot send quotation for order in state ${order.state}`);
    }
    return this.orderRepo.updateState(orderId, 'QUOTATION_SENT');
  }

  async confirmOrder(orderId: string) {
    const order = await this.orderRepo.findById(orderId);
    if (!order) throw new Error('Order not found');
    if (order.state !== 'QUOTATION' && order.state !== 'QUOTATION_SENT') {
      throw new Error(`Cannot confirm order in state ${order.state}`);
    }
    for (const item of order.order_items) {
      await this.checkAvailability(item.product, item.quantity, order.scheduled_pickup_at, order.scheduled_return_at);
    }
    return this.orderRepo.updateState(orderId, 'SALES_ORDER');
  }

  async createInvoice(orderId: string) {
    const order = await this.orderRepo.findById(orderId);
    if (!order) throw new Error('Order not found');

    const validStates = ['SALES_ORDER', 'PICKED_UP', 'RETURNED'];
    if (!validStates.includes(order.state)) {
      throw new Error(`Invoices can only be generated for confirmed Sales Orders or later.`);
    }

    if (order.invoices && order.invoices.length > 0) {
      return order.invoices[0];
    }

    const invoice = await this.orderRepo.createInvoice(orderId);

    const finalPdfUrl = '/orders/' + orderId + '/invoices/' + invoice.id;
    await this.db.invoice.update({
      where: { id: invoice.id },
      data: { pdf_url: finalPdfUrl },
    });

    return { ...invoice, pdf_url: finalPdfUrl };
  }

  async invoicePDF(orderId: string, invoiceId: string) {
    const order = await this.getOrderById(orderId);
    const invoice = order.invoices.find(item => item.id === invoiceId);
    if (!invoice) return null;
    return generateInvoicePDF({
      invoiceNumber: invoice.invoice_number,
      issuedAt: invoice.issued_at,
      customerName: order.customer.name,
      customerEmail: order.customer.email,
      companyName: order.vendor.company_name,
      gstNo: order.vendor.gst_no,
      items: order.order_items.map((item) => ({
        name: item.product.name,
        quantity: item.quantity,
        unitPrice: item.unit_price,
        lineTotal: item.line_total,
      })),
      deposit: order.payments.find(payment => payment.type === 'DEPOSIT' && payment.status === 'HELD')?.amount ?? 0,
      totalAmount: order.total_amount,
      pickupDate: order.scheduled_pickup_at,
      returnDate: order.scheduled_return_at,
      status: invoice.status,
    });
  }

  async markPickedUp(orderId: string, notes?: string) {
    const order = await this.orderRepo.findById(orderId);
    if (!order) throw new Error('Order not found');

    if (order.state !== 'SALES_ORDER') {
      throw new Error(`Pickup requires order to be in Sales Order state.`);
    }

    await this.orderRepo.updateStockOnPickupOrReturn(orderId, false);

    await this.orderRepo.addPickupReturnLog({
      order_id: orderId,
      type: 'PICKUP',
      condition_notes: notes || 'Item picked up in clean, good condition.',
    });

    return this.orderRepo.updateState(orderId, 'PICKED_UP');
  }

  async requestReturn(orderId: string) {
    const order = await this.getOrderById(orderId);
    if (order.state !== 'PICKED_UP') throw new Error('Returns are available after pickup.');
    const existing = order.pickup_return_logs.find(log => log.type === 'RETURN_REQUESTED');
    if (existing) return existing;
    return this.orderRepo.addPickupReturnLog({ order_id: orderId, type: 'RETURN_REQUESTED' });
  }

  async markReturned(orderId: string, notes?: string, conditionPass: boolean = true, damageFee?: number) {
    const order = await this.orderRepo.findById(orderId);
    if (!order) throw new Error('Order not found');

    if (order.state !== 'PICKED_UP') {
      throw new Error(`Return requires order to be Picked Up state.`);
    }

    const actualReturnAt = new Date();
    const scheduledReturnAt = new Date(order.scheduled_return_at);
    const isLate = actualReturnAt > scheduledReturnAt;

    const calculatedLateFee = lateFee(order, actualReturnAt);

    // Calculate total security deposit held
    let depositAmount = 0;
    const heldPayment = order.payments?.find((p) => p.type === 'DEPOSIT' && (p.status === 'HELD' || p.status === 'COMPLETED'));
    if (heldPayment) {
      depositAmount = heldPayment.amount;
    } else {
      const depositItem = order.order_items.find(
        (item) => item.product.product_type === 'SERVICE' && item.product.name.toLowerCase().includes('deposit')
      );
      if (depositItem) {
        depositAmount = depositItem.line_total;
      } else {
        for (const item of order.order_items) {
          if (item.product.security_deposit_amount) {
            depositAmount += item.product.security_deposit_amount * item.quantity;
          }
        }
      }
    }

    const hasDamageFeeInput = damageFee !== undefined && damageFee !== null && !Number.isNaN(Number(damageFee));
    const requestedDamageFee = hasDamageFeeInput ? Math.max(0, Number(damageFee)) : 0;
    const damageFeeAmount = conditionPass ? 0 : hasDamageFeeInput ? requestedDamageFee : depositAmount;

    let remainingDeposit = depositAmount;

    if (calculatedLateFee > 0) {
      const lateFeeDeducted = Math.min(remainingDeposit, calculatedLateFee);
      const lateFeeDue = calculatedLateFee - lateFeeDeducted;
      remainingDeposit -= lateFeeDeducted;

      if (lateFeeDeducted > 0) {
        await this.orderRepo.createPayment({
          order_id: orderId,
          amount: lateFeeDeducted,
          type: 'LATE_FEE',
          status: 'DEDUCTED',
          method: 'DEPOSIT_DEDUCTION',
          transaction_ref: `LATE_FEE_DEDUCTION_${Date.now()}`,
        });
      }

      if (lateFeeDue > 0) {
        await this.orderRepo.createPayment({
          order_id: orderId,
          amount: lateFeeDue,
          type: 'LATE_FEE',
          status: 'DUE',
          method: 'BALANCE_DUE',
          transaction_ref: `LATE_FEE_DUE_${Date.now()}`,
        });
      }
    }

    if (damageFeeAmount > 0) {
      const damageFeeDeducted = Math.min(remainingDeposit, damageFeeAmount);
      const damageFeeDue = damageFeeAmount - damageFeeDeducted;
      remainingDeposit -= damageFeeDeducted;

      if (damageFeeDeducted > 0) {
        await this.orderRepo.createPayment({
          order_id: orderId,
          amount: damageFeeDeducted,
          type: 'DAMAGE_FEE',
          status: 'DEDUCTED',
          method: 'DEPOSIT_DEDUCTION',
          transaction_ref: `DAMAGE_FEE_DEDUCTION_${Date.now()}`,
        });
      }

      if (damageFeeDue > 0) {
        await this.orderRepo.createPayment({
          order_id: orderId,
          amount: damageFeeDue,
          type: 'DAMAGE_FEE',
          status: 'DUE',
          method: 'BALANCE_DUE',
          transaction_ref: `DAMAGE_FEE_DUE_${Date.now()}`,
        });
      }
    }

    if (depositAmount > 0) {
      await this.orderRepo.createPayment({
        order_id: orderId,
        amount: remainingDeposit,
        type: 'DEPOSIT',
        status: remainingDeposit > 0 ? (calculatedLateFee > 0 || damageFeeAmount > 0 ? 'PARTIALLY_REFUNDED' : 'REFUNDED') : 'FORFEITED',
        method: 'REFUND',
        transaction_ref: `REFUND_DEP_BAL_${Date.now()}`,
      });
    }

    await this.orderRepo.updateStockOnPickupOrReturn(orderId, true);

    await this.orderRepo.addPickupReturnLog({
      order_id: orderId,
      type: 'RETURN',
      condition_notes: notes || (conditionPass ? 'Returned on-time in pristine condition.' : damageFeeAmount > 0 ? `Returned with notes/inspection check. Damage fee ₹${damageFeeAmount} applied.` : 'Returned with notes/inspection check.'),
    });

    return this.orderRepo.updateState(orderId, 'RETURNED', actualReturnAt, isLate);
  }

  async cancelOrder(orderId: string) {
    const order = await this.orderRepo.findById(orderId);
    if (!order) throw new Error('Order not found');
    if (!['QUOTATION', 'QUOTATION_SENT', 'SALES_ORDER'].includes(order.state)) {
      throw new Error(`Only pending or confirmed rentals can be cancelled.`);
    }
    return this.orderRepo.updateState(orderId, 'CANCELLED');
  }
}
