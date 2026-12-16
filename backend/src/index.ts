import paymentRoutes from './routes/payment.routes';
import { rateLimit } from 'express-rate-limit';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import path from 'path';
import { config } from './config';

import authRoutes from './routes/auth.routes';
import productRoutes from './routes/product.routes';
import pricelistRoutes from './routes/pricelist.routes';
import orderRoutes from './routes/order.routes';
import dashboardRoutes from './routes/dashboard.routes';
import couponRoutes from './routes/coupon.routes';
import wishlistRoutes from './routes/wishlist.routes';
import notificationRoutes from './routes/notification.routes';
import contactRoutes from './routes/contact.routes';

const app = express();
if (process.env.RENDER === 'true') app.set('trust proxy', 1);
app.set('json replacer', (key: string, value: unknown) => {
  if (key === 'password_hash' || key === 'cost_price') return undefined;
  if (key === 'error' && typeof value === 'string' && /prisma|invocation|database server|\n/i.test(value)) {
    return 'Unable to complete this request. Check your details and try again.';
  }
  return value;
});

// Middleware
app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(cors({ origin: '*' }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const uploadsDir = path.join(process.cwd(), 'uploads');
app.use('/uploads', (req, res, next) => {
  try {
    if (!/\.(png|webp|jpe?g|gif)$/i.test(decodeURIComponent(req.path))) return res.sendStatus(404);
    next();
  } catch {
    res.sendStatus(400);
  }
}, express.static(uploadsDir));

// API Router Mounts (REST versioned under /api/v1/)
app.use('/api/v1/payments', paymentRoutes);
app.use('/api/v1/auth', rateLimit({
  windowMs: 15 * 60 * 1000, limit: 30,
  skip: req => req.method !== 'POST',
  message: { error: 'Too many attempts. Please try again later.' },
}), authRoutes);
app.use('/api/v1/products', productRoutes);
app.use('/api/v1/pricelists', pricelistRoutes);
app.use('/api/v1/orders', orderRoutes);
app.use('/api/v1/dashboard', dashboardRoutes);
app.use('/api/v1/coupons', couponRoutes);
app.use('/api/v1/wishlist', wishlistRoutes);
app.use('/api/v1/notifications', notificationRoutes);
app.use('/api/v1/contact', rateLimit({
  windowMs: 60000, limit: 5, skip: req => req.method !== 'POST',
}), contactRoutes);

// Health check
app.get('/api/v1/health', (req, res) => {
  res.status(200).json({ success: true, message: 'TwinSix Rentals API operational 🚀' });
});

// Error handling middleware
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('Unhandled server error:', err);
  res.status(500).json({
    success: false,
    error: 'Internal Server Error',
  });
});

if (require.main === module) app.listen(config.port, () => {
  console.log(`⚡ TwinSix Rentals API Server listening on port ${config.port}`);
});

export default app;
