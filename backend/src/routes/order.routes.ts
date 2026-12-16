import { OrderService } from '../services/order.service';
import { Router } from 'express';
import { OrderController } from '../controllers/order.controller';
import { prisma } from '../config';
import { AuthenticatedRequest, authenticateToken, requireRole } from '../middleware/auth';

const router = Router();
const controller = new OrderController();

router.use(authenticateToken);
router.use('/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const user = req.user!;
    if (user.role === 'ADMIN') return next();
    const order = await prisma.order.findUnique({
      where: { id: req.params.id },
      select: { vendor_id: true, customer_id: true },
    });
    if (order && ((user.role === 'CUSTOMER' && order.customer_id === user.userId) ||
        (user.role === 'VENDOR' && order.vendor_id === user.vendorId))) return next();
    res.status(404).json({ success: false, error: 'Order not found' });
  } catch (error) {
    next(error);
  }
});

router.get('/', controller.getOrders);
router.get('/:id/invoices/:invoiceId', async (req, res, next) => {
  try {
    const pdf = await new OrderService().invoicePDF(req.params.id, req.params.invoiceId);
    if (!pdf) return res.sendStatus(404);
    res.set('Cache-Control', 'private, no-store');
    res.attachment('invoice-' + req.params.invoiceId + '.pdf').send(pdf);
  } catch (error) {
    next(error);
  }
});
router.get('/:id', controller.getOrderById);
router.post('/', requireRole(['ADMIN', 'CUSTOMER']), controller.createOrder);

// State transitions
router.patch('/:id/send-quotation', requireRole(['VENDOR', 'ADMIN']), controller.sendQuotation);
router.patch('/:id/confirm', requireRole(['VENDOR', 'ADMIN', 'CUSTOMER']), controller.confirmOrder);
router.post('/:id/create-invoice', requireRole(['VENDOR', 'ADMIN', 'CUSTOMER']), controller.createInvoice);
router.patch('/:id/pickup', requireRole(['VENDOR', 'ADMIN']), controller.pickupOrder);
router.patch('/:id/request-return', requireRole(['CUSTOMER']), controller.requestReturn);
router.patch('/:id/return', requireRole(['VENDOR', 'ADMIN']), controller.returnOrder);
router.patch('/:id/cancel', controller.cancelOrder);

export default router;
