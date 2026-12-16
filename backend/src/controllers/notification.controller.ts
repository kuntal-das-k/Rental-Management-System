import { Response } from 'express';
import { prisma } from '../config';
import { AuthenticatedRequest } from '../middleware/auth';

export class NotificationController {
  async getNotifications(req: AuthenticatedRequest, res: Response) {
    try {
      const userId = req.user!.userId;
      const notifications = await prisma.notification.findMany({
        where: { user_id: userId },
        orderBy: { sent_at: 'desc' },
        take: 20,
      });

      return res.status(200).json({ success: true, data: notifications });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async markAsRead(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;
      await prisma.notification.update({
        where: { id, user_id: req.user!.userId },
        data: { status: 'READ' },
      });
      return res.status(200).json({ success: true });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
}
