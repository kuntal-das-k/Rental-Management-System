import { Request, Response } from 'express';
import { AuthService } from '../services/auth.service';
import { AuthenticatedRequest } from '../middleware/auth';

const authService = new AuthService();

export class AuthController {
  async login(req: Request, res: Response) {
    try {
      const { email, password } = req.body;
      const result = await authService.login(email, password);
      return res.status(200).json({ success: true, data: result });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async googleLogin(req: Request, res: Response) {
    try {
      const data = await authService.googleLogin(req.body.credential);
      return res.json({ success: true, data });
    } catch (error: any) {
      if (error.code === 'P2002') {
        return res.status(409).json({ error: 'This email already has an account. Sign in with your password.' });
      }
      return res.status(400).json({ error: 'Google sign-in failed. Try again or use your email and password.' });
    }
  }

  async signupCustomer(req: Request, res: Response) {
    try {
      const result = await authService.signupCustomer(req.body);
      return res.status(201).json({ success: true, data: result });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async signupVendor(req: Request, res: Response) {
    try {
      const result = await authService.signupVendor(req.body);
      return res.status(201).json({ success: true, data: result });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async resetPassword(req: Request, res: Response) {
    try {
      const { email } = req.body;
      const result = await authService.resetPassword(email, req.body.token, req.body.password);
      return res.status(200).json({ success: true, data: result });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async getUsers(req: AuthenticatedRequest, res: Response) {
    try {
      const users = await authService.getAllUsers();
      return res.status(200).json({ success: true, data: users });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async toggleUserActive(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;
      const { isActive, reason, statusAction } = req.body;
      const updated = await authService.toggleUserActive(id, isActive, reason, statusAction);
      return res.status(200).json({ success: true, data: updated });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async getProfile(req: AuthenticatedRequest, res: Response) {
    try {
      const userId = req.user?.userId;
      if (!userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
      const profile = await authService.getProfile(userId);
      return res.status(200).json({ success: true, data: profile });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async updateProfile(req: AuthenticatedRequest, res: Response) {
    try {
      const userId = req.user?.userId;
      if (!userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
      const updated = await authService.updateProfile(userId, req.body);
      return res.status(200).json({ success: true, data: updated });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
}
