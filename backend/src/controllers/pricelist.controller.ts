import { prisma } from '../config';
import { z } from 'zod';
import { Response } from 'express';
import { PricelistService } from '../services/pricelist.service';
import { AuthenticatedRequest } from '../middleware/auth';

const pricelistService = new PricelistService();

export class PricelistController {
  async getPricelists(req: AuthenticatedRequest, res: Response) {
    try {
      const vendorId = req.user!.vendorId || (req.query.vendorId as string);
      if (!vendorId) {
        return res.status(400).json({ success: false, error: 'Vendor ID is required' });
      }
      const lists = await pricelistService.getPricelists(vendorId);
      return res.status(200).json({ success: true, data: lists });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async createPricelist(req: AuthenticatedRequest, res: Response) {
    try {
      const vendorId = req.user!.vendorId!;
      const { name, isDefault } = req.body;
      const list = await pricelistService.createPricelist(vendorId, name, isDefault);
      return res.status(201).json({ success: true, data: list });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async addRule(req: AuthenticatedRequest, res: Response) {
    try {
      const input = z.object({
        pricelist_id: z.string().min(1),
        product_id: z.string().min(1).optional(),
        price_type: z.enum(['DISCOUNT', 'FIXED']),
        value: z.number().finite().nonnegative(),
        min_qty: z.number().int().positive().default(1),
        valid_from: z.coerce.date().optional(),
        valid_to: z.coerce.date().optional(),
        selectable: z.boolean().optional(),
      }).parse(req.body);
      const list = await prisma.pricelist.findUnique({ where: { id: input.pricelist_id } });
      if (!list || (req.user!.role !== 'ADMIN' && list.vendor_id !== req.user!.vendorId)) {
        return res.status(404).json({ error: 'Pricelist unavailable' });
      }
      if (input.product_id && !await prisma.product.findFirst({
        where: { id: input.product_id, vendor_id: list.vendor_id },
      })) return res.status(400).json({ error: 'Product unavailable' });
      const rule = await pricelistService.addRule(input);
      return res.status(201).json({ success: true, data: rule });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async deleteRule(req: AuthenticatedRequest, res: Response) {
    try {
      const { ruleId } = req.params;
      if (req.user!.role !== 'ADMIN' && !await prisma.pricelistRule.findFirst({
        where: { id: ruleId, pricelist: { vendor_id: req.user!.vendorId } },
      })) return res.status(404).json({ error: 'Rule unavailable' });
      await pricelistService.deleteRule(ruleId);
      return res.status(200).json({ success: true, data: { message: 'Rule deleted successfully' } });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
}
