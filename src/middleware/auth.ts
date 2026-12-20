import type { Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import type { RequestWithAuth } from '../types.js';

const ISSUER = 'autoblog-api';

interface TokenPayload {
  userId: string;
  email: string;
  v: number; // token version
}

export function signToken(user: { id: string; email: string; tokenVersion: number }): string {
  return jwt.sign({ userId: user.id, email: user.email, v: user.tokenVersion } satisfies TokenPayload, env.JWT_SECRET, {
    algorithm: 'HS256',
    issuer: ISSUER,
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  });
}

export const requireAuth = async (req: RequestWithAuth, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, error: 'Authentication required' });
  }

  let decoded: TokenPayload;
  try {
    decoded = jwt.verify(authHeader.substring(7), env.JWT_SECRET, {
      algorithms: ['HS256'],
      issuer: ISSUER,
    }) as TokenPayload;
  } catch {
    return res.status(401).json({ success: false, error: 'Session expired. Please log in again.' });
  }

  try {
    // Make sure the account still exists and the token has not been revoked.
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: { id: true, email: true, tokenVersion: true },
    });
    if (!user || user.tokenVersion !== (decoded.v ?? 0)) {
      return res.status(401).json({ success: false, error: 'Session expired. Please log in again.' });
    }
    req.auth = { userId: user.id, sessionClaims: { email: user.email } };
    next();
  } catch (error) {
    next(error);
  }
};
