import { randomBytes } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { UserRepository } from '../repositories/user.repository';
import { validatePasswordStrength, hashPassword, comparePassword } from '../utils/password';
import { generateTokens } from '../utils/jwt';
import jwt from 'jsonwebtoken';
import { config, prisma } from '../config';

const google = new OAuth2Client();
const userRepo = new UserRepository();

function validateEmail(email: string): { valid: boolean; message: string } {
  if (!email || typeof email !== 'string') {
    return { valid: false, message: 'Email address is required' };
  }

  const trimmed = email.trim().toLowerCase();

  if (trimmed.length === 0) {
    return { valid: false, message: 'Email address cannot be empty' };
  }

  if (trimmed.length > 254) {
    return { valid: false, message: 'Email address is too long (max 254 characters)' };
  }

  // RFC 5322 compliant regex
  const emailRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
  if (!emailRegex.test(trimmed)) {
    return { valid: false, message: 'Please enter a valid email address (e.g. user@example.com)' };
  }

  // Must have at least one dot in the domain part
  const [, domain] = trimmed.split('@');
  if (!domain || !domain.includes('.')) {
    return { valid: false, message: 'Email domain must include a valid TLD (e.g. .com, .in, .org)' };
  }

  // Domain TLD must be at least 2 characters
  const tld = domain.split('.').pop();
  if (!tld || tld.length < 2) {
    return { valid: false, message: 'Email domain has an invalid TLD' };
  }

  return { valid: true, message: '' };
}

export class AuthService {
  async login(email: string, password: string) {
    // Validate email format before querying database
    const emailCheck = validateEmail(email);
    if (!emailCheck.valid) {
      throw new Error(emailCheck.message);
    }

    const normalizedEmail = email.trim().toLowerCase();
    const user = await userRepo.findByEmail(normalizedEmail);
    if (!user || !user.is_active) {
      throw new Error('Invalid User ID or Password');
    }

    const match = await comparePassword(password, user.password_hash);
    if (!match) {
      throw new Error('Invalid User ID or Password');
    }

    return this.session(user);
  }

  async googleLogin(credential: string) {
    const audience = process.env.GOOGLE_CLIENT_ID;
    if (!audience || typeof credential !== 'string' || !credential) throw new Error('Missing credentials');
    const ticket = await google.verifyIdToken({ idToken: credential, audience });
    const profile = ticket.getPayload();
    if (!profile?.sub || !profile.email || profile.email_verified !== true) {
      throw new Error('Google email verification required');
    }

    // Stable Google subject keeps separate accounts from linking by email alone.
    const id = 'google:' + profile.sub;
    const email = profile.email.trim().toLowerCase();
    const user = await prisma.user.upsert({
      where: { id },
      update: {},
      create: {
        id, email, role: 'CUSTOMER',
        first_name: profile.given_name || profile.name || 'Customer',
        last_name: profile.family_name || '',
        name: profile.name || email,
        password_hash: await hashPassword(randomBytes(32).toString('hex')),
      },
      include: { vendor_profile: true },
    });
    if (!user.is_active || user.role !== 'CUSTOMER' || user.email !== email) {
      throw new Error('Customer access unavailable');
    }
    return this.session(user);
  }

  private session(user: NonNullable<Awaited<ReturnType<UserRepository['findByEmail']>>>) {
    const tokens = generateTokens({
      userId: user.id,
      email: user.email,
      role: user.role as any,
      vendorId: user.vendor_profile?.id,
    });

    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        is_active: user.is_active,
        vendorId: user.vendor_profile?.id,
        companyName: user.vendor_profile?.company_name,
      },
      ...tokens,
    };
  }

  async signupCustomer(data: {
    firstName: string;
    lastName: string;
    email: string;
    password: string;
    confirmPassword: string;
  }) {
    if (data.password !== data.confirmPassword) {
      throw new Error('Password and Confirm Password do not match');
    }

    const validation = validatePasswordStrength(data.password);
    if (!validation.valid) {
      throw new Error(validation.message);
    }

    // Validate email format
    const emailCheck = validateEmail(data.email);
    if (!emailCheck.valid) {
      throw new Error(emailCheck.message);
    }

    const normalizedEmail = data.email.trim().toLowerCase();
    const existingUser = await userRepo.findByEmail(normalizedEmail);
    if (existingUser) {
      throw new Error('Email address is already registered');
    }

    const passwordHash = await hashPassword(data.password);
    const user = await userRepo.createCustomer({
      firstName: data.firstName,
      lastName: data.lastName,
      email: normalizedEmail,
      passwordHash,
    });

    const tokens = generateTokens({
      userId: user.id,
      email: user.email,
      role: user.role as any,
    });

    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
      ...tokens,
    };
  }

  async signupVendor(data: {
    firstName: string;
    lastName: string;
    companyName: string;
    productCategory: string;
    gstNo: string;
    email: string;
    password: string;
    confirmPassword: string;
  }) {
    if (data.password !== data.confirmPassword) {
      throw new Error('Password and Confirm Password do not match');
    }

    const validation = validatePasswordStrength(data.password);
    if (!validation.valid) {
      throw new Error(validation.message);
    }

    if (!data.companyName || !data.productCategory || !data.gstNo) {
      throw new Error('Company Name, Product Category, and GST No are required');
    }

    // Validate email format
    const emailCheck = validateEmail(data.email);
    if (!emailCheck.valid) {
      throw new Error(emailCheck.message);
    }

    const normalizedEmail = data.email.trim().toLowerCase();
    const existingUser = await userRepo.findByEmail(normalizedEmail);
    if (existingUser) {
      throw new Error('Email address is already registered');
    }

    const passwordHash = await hashPassword(data.password);
    const user = await userRepo.createVendor({
      firstName: data.firstName,
      lastName: data.lastName,
      companyName: data.companyName,
      productCategory: data.productCategory,
      gstNo: data.gstNo,
      email: normalizedEmail,
      passwordHash,
    });

    return this.session(user);
  }

  async resetPassword(email: string, token?: string, password?: string) {
    if (!validateEmail(email).valid) throw new Error('Enter a valid email address');
    const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    const invalid = 'Reset link is invalid or expired';
    if (token !== undefined) {
      if (!user?.is_active || !token) throw new Error(invalid);
      try {
        jwt.verify(token, config.jwtSecret + user.password_hash, {
          audience: 'password-reset', subject: user.id, algorithms: ['HS256'],
        });
      } catch {
        throw new Error(invalid);
      }
      if (typeof password !== 'string') throw new Error('Enter a new password');
      const validation = validatePasswordStrength(password);
      if (!validation.valid) throw new Error(validation.message);
      const changed = await prisma.user.updateMany({
        where: { id: user.id, password_hash: user.password_hash },
        data: { password_hash: await hashPassword(password) },
      });
      if (!changed.count) throw new Error(invalid);
      return { message: 'Password updated. Sign in with your new password.' };
    }

    const { RESEND_API_KEY, RESET_FROM_EMAIL } = process.env;
    if (!RESEND_API_KEY || !RESET_FROM_EMAIL) throw new Error('Password reset email is not configured.');
    if (user?.is_active) {
      const link = new URL('/reset-password', config.frontendUrl);
      link.hash = new URLSearchParams({
        email: user.email,
        token: jwt.sign({}, config.jwtSecret + user.password_hash, {
          subject: user.id, audience: 'password-reset', expiresIn: '15m',
        }),
      }).toString();
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + RESEND_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: RESET_FROM_EMAIL, to: [user.email], subject: 'Reset your TwinSix password',
          text: 'Use this link within 15 minutes to set a new password: ' + link.href,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error('Unable to send reset email. Please try again later.');
    }
    return { message: 'If your account is active, check your email for a reset link.' };
  }

  async getAllUsers() {
    return userRepo.getAllUsers();
  }

  async toggleUserActive(userId: string, isActive: boolean, reason?: string, statusAction?: string) {
    const updated = await userRepo.toggleUserActiveStatus(userId, isActive);

    if (reason && reason.trim().length > 0) {
      try {
        const actionLabel = statusAction || (isActive ? 'ACTIVATED' : 'DEACTIVATED');
        await prisma.notification.create({
          data: {
            user_id: userId,
            type: 'ACCOUNT_STATUS_CHANGE',
            channel: 'IN_APP',
            payload: JSON.stringify({
              action: actionLabel,
              reason: reason.trim(),
              message: `Account status updated to ${actionLabel} by Admin. Reason: "${reason.trim()}"`,
            }),
            status: 'UNREAD',
          },
        });
      } catch (err) {
        console.error('Failed to log notification:', err);
      }
    }

    return updated;
  }

  async getProfile(userId: string) {
    const user = await userRepo.findById(userId);
    if (!user) throw new Error('User not found');
    return user;
  }

  async updateProfile(userId: string, data: any) {
    return userRepo.updateProfile(userId, data);
  }
}
