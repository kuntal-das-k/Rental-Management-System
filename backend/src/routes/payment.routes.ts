import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { authenticateToken, AuthenticatedRequest, requireRole } from '../middleware/auth';
import { finishPayment, paymentMode, startPayment } from '../services/razorpay';

const router = Router();
router.get('/mode', (_req, res) => res.json({ mode: paymentMode() }));
router.use(authenticateToken, requireRole(['CUSTOMER']), rateLimit({ windowMs: 60000, limit: 30 }));

for (const [path, action] of [['/start', startPayment], ['/verify', finishPayment]] as const) {
  router.post(path, async (req: AuthenticatedRequest, res) => {
    if (paymentMode() !== 'razorpay-test') return res.status(503).json({ error: 'Test payments are unavailable.' });
    try {
      const data = await action(req.user!.userId, req.body);
      return res.json({ success: true, data });
    } catch {
      const error = path === '/start'
        ? 'Cannot start checkout. Check dates, price and stock, then try again.'
        : 'Booking unconfirmed. Check My Orders and retry verification before starting another payment.';
      return res.status(400).json({ error });
    }
  });
}
export default router;
