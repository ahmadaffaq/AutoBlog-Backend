import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/prisma.js';
import { requireAuth, signToken } from '../middleware/auth.js';
import type { RequestWithAuth } from '../types.js';

const router: Router = Router();

const BCRYPT_ROUNDS = 12;
// Pre-computed hash used to keep login timing constant when the email doesn't exist.
const DUMMY_HASH = bcrypt.hashSync('autoblog-timing-equaliser', BCRYPT_ROUNDS);

const email = z
  .string()
  .trim()
  .toLowerCase()
  .email('Please enter a valid email address')
  .max(254);

const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password is too long')
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/[0-9]/, 'Password must contain a number');

const signupSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  email,
  password,
});

const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Password is required').max(128),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: password,
});

const firstIssue = (error: z.ZodError) => error.issues[0]?.message || 'Invalid input';

const publicUser = (user: { id: string; name: string; email: string; plan: string; createdAt?: Date }) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  plan: user.plan,
  ...(user.createdAt ? { createdAt: user.createdAt } : {}),
});

router.post('/signup', async (req, res, next) => {
  try {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: firstIssue(parsed.error) });
    }
    const { name, email, password } = parsed.data;

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return res.status(409).json({ success: false, error: 'An account with this email already exists' });
    }

    const user = await prisma.user.create({
      data: { name, email, password: await bcrypt.hash(password, BCRYPT_ROUNDS), plan: 'FREE' },
    });

    res.status(201).json({ success: true, data: { user: publicUser(user), token: signToken(user) } });
  } catch (error) {
    next(error);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: firstIssue(parsed.error) });
    }
    const { email, password } = parsed.data;

    const user = await prisma.user.findUnique({ where: { email } });
    const valid = await bcrypt.compare(password, user?.password ?? DUMMY_HASH);
    if (!user || !valid) {
      return res.status(401).json({ success: false, error: 'Invalid email or password' });
    }

    res.json({ success: true, data: { user: publicUser(user), token: signToken(user) } });
  } catch (error) {
    next(error);
  }
});

router.get('/me', requireAuth, async (req: RequestWithAuth, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });
    res.json({ success: true, data: publicUser(user) });
  } catch (error) {
    next(error);
  }
});

router.post('/change-password', requireAuth, async (req: RequestWithAuth, res, next) => {
  try {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: firstIssue(parsed.error) });
    }
    const user = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
    if (!user || !(await bcrypt.compare(parsed.data.currentPassword, user.password))) {
      return res.status(400).json({ success: false, error: 'Current password is incorrect' });
    }
    // Bumping tokenVersion signs the user out on every other device.
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { password: await bcrypt.hash(parsed.data.newPassword, BCRYPT_ROUNDS), tokenVersion: { increment: 1 } },
    });
    res.json({ success: true, data: { token: signToken(updated) } });
  } catch (error) {
    next(error);
  }
});

router.post('/logout-all', requireAuth, async (req: RequestWithAuth, res, next) => {
  try {
    await prisma.user.update({ where: { id: req.auth!.userId }, data: { tokenVersion: { increment: 1 } } });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

export { router as authRouter };
