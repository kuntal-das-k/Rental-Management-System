import { paymentMode } from '../services/razorpay';
import { Response } from 'express';
import { OrderService } from '../services/order.service';
import { AuthenticatedRequest } from '../middleware/auth';

import { prisma } from '../config';

const orderService = new OrderService();

function writeOrder<T>(action: (service: OrderService) => Promise<T>) {
  return prisma.$transaction(tx => action(new OrderService(tx)), { timeout: 15000, isolationLevel: 'Serializable' });
}

export class OrderController {
  async getOrders(req: AuthenticatedRequest, res: Response) {
    try {
      const user = req.user!;
      const { state, search, page, limit, customerId, vendorId } = req.query;

      const filters: any = {
        state: state as string,
        search: search as string,
        page: page ? parseInt(page as string, 10) : 1,
        limit: limit ? parseInt(limit as string, 10) : 50,
      };

      if (user.role === 'CUSTOMER') {
        filters.customerId = user.userId;
      } else if (user.role === 'VENDOR') {
        let vId = user.vendorId;
        if (!vId) {
          const { prisma } = require('../config');
          const v = await prisma.vendor.findUnique({ where: { user_id: user.userId } });
          vId = v?.id;
        }
        if (!vId) throw new Error('Missing vendor profile');
        filters.vendorId = vId;
      } else if (user.role === 'ADMIN') {
        if (customerId) filters.customerId = customerId as string;
        if (vendorId) filters.vendorId = vendorId as string;
      }

      const result = await orderService.getOrders(filters);
      return res.status(200).json({ success: true, data: result.orders, meta: result.meta });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async getOrderById(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;
      const order = await orderService.getOrderById(id);
      return res.status(200).json({ success: true, data: order });
    } catch (err: any) {
      return res.status(404).json({ success: false, error: err.message });
    }
  }

  async createOrder(req: AuthenticatedRequest, res: Response) {
    try {
      const admin = req.user!.role === 'ADMIN';
      if (!admin && paymentMode() !== 'demo') {
        return res.status(403).json({ error: 'Use verified checkout.' });
      }
      const customerId = admin ? req.body.customerId || req.body.customer_id : req.user!.userId;
      if (!admin && (req.body.onTheSpot || req.body.inStoreRental)) {
        return res.status(403).json({ success: false, error: 'Admin required' });
      }
      const order = await writeOrder(async service => {
        const created = await service.createOrder(customerId, admin ? req.body : { ...req.body, paymentMethod: 'DEMO' });
        if (!req.body.checkout || !created || created.state !== 'QUOTATION') return created;
        await service.confirmOrder(created.id);
        await service.createInvoice(created.id);
        return service.getOrderById(created.id);
      });
      return res.status(201).json({ success: true, data: order });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async sendQuotation(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;
      const order = await writeOrder(service => service.sendQuotation(id));
      return res.status(200).json({ success: true, data: order });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async confirmOrder(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;
      const order = await writeOrder(service => service.confirmOrder(id));
      return res.status(200).json({ success: true, data: order });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async createInvoice(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;
      const invoice = await writeOrder(service => service.createInvoice(id));
      return res.status(201).json({ success: true, data: invoice });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async pickupOrder(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;
      const { conditionNotes } = req.body;
      const order = await writeOrder(service => service.markPickedUp(id, conditionNotes));
      return res.status(200).json({ success: true, data: order });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async requestReturn(req: AuthenticatedRequest, res: Response) {
    try {
      const request = await writeOrder(service => service.requestReturn(req.params.id));
      return res.json({ success: true, data: request });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async returnOrder(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;
      const { conditionNotes, conditionPass, damageFee, damage_fee, damageAmount, damage_amount } = req.body;
      const normalizedConditionPass = conditionPass === undefined ? true : conditionPass !== false && conditionPass !== 'false';
      const rawDamageFee = damageFee ?? damage_fee ?? damageAmount ?? damage_amount;
      const parsedDamageFee = rawDamageFee === undefined || rawDamageFee === null || rawDamageFee === '' ? undefined : Number(rawDamageFee);
      const damageFeeValue = parsedDamageFee === undefined ? undefined : Number.isNaN(parsedDamageFee) ? 0 : parsedDamageFee;
      const order = await writeOrder(service => service.markReturned(id, conditionNotes, normalizedConditionPass, damageFeeValue));
      return res.status(200).json({ success: true, data: order });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async cancelOrder(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;
      const order = await writeOrder(service => service.cancelOrder(id));
      return res.status(200).json({ success: true, data: order });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
}
