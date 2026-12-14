import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export function generateAccessToken(user) {
  return jwt.sign(
    {
      sub: user._id.toString(),
      role: user.role,
      email: user.email,
      tv: Number(user.tokenVersion || 0)
    },
    env.jwtAccessSecret,
    { expiresIn: env.jwtAccessExpiresIn }
  );
}

export function generateRefreshToken(user) {
  return jwt.sign(
    { sub: user._id.toString(), type: 'refresh' },
    env.jwtRefreshSecret,
    { expiresIn: env.jwtRefreshExpiresIn }
  );
}

export function verifyAccessToken(token) {
  return jwt.verify(token, env.jwtAccessSecret);
}

export function verifyRefreshToken(token) {
  return jwt.verify(token, env.jwtRefreshSecret);
}

export function generateEmailVerificationToken(email, purpose = 'registration') {
  return jwt.sign(
    {
      email: String(email || '').toLowerCase().trim(),
      type: 'registration_email_verified',
      purpose
    },
    env.jwtAccessSecret,
    { expiresIn: '20m' }
  );
}

export function verifyEmailVerificationToken(token, expectedEmail) {
  const decoded = jwt.verify(token, env.jwtAccessSecret);
  const cleanEmail = String(expectedEmail || '').toLowerCase().trim();
  if (
    !decoded ||
    decoded.type !== 'registration_email_verified' ||
    String(decoded.email || '').toLowerCase().trim() !== cleanEmail
  ) {
    throw new Error('Email verification token mismatch');
  }
  return decoded;
}
