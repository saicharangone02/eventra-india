import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';
import {
  register,
  partnerRegister,
  sendRegistrationOtp,
  verifyRegistrationOtp,
  resubmitKyc,
  getPartnerPlans,
  login,
  loginOrganizer,
  loginVendor,
  loginStaff,
  loginSuperAdmin,
  refresh,
  logout,
  getMe,
  updateProfile,
  getRolesMatrix,
  downloadKycDocument,
  getStorageStatus,
  uploadMediaToS3,
  serveMediaFromS3,
  listStoredDocuments,
  downloadStoredDocument,
  forgotPassword,
  verifyResetOtp,
  resetPassword,
  getStaffInviteInfo,
  activateStaffInvite,
  submitContactInquiry
} from '../controllers/authController.js';
import { protect, optionalAuth } from '../middleware/auth.js';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.nodeEnv === 'test' ? 1000 : 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many authentication attempts. Please try again in 15 minutes.' }
});

const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.nodeEnv === 'test' ? 1000 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many password reset requests. Please wait 15 minutes before retrying.' }
});

router.get('/roles', getRolesMatrix);
router.get('/plans', getPartnerPlans);
router.post('/contact', otpLimiter, optionalAuth, submitContactInquiry);
router.post('/send-registration-otp', otpLimiter, sendRegistrationOtp);
router.post('/verify-registration-otp', otpLimiter, verifyRegistrationOtp);
router.post('/register', authLimiter, register);
router.post('/partner-register', authLimiter, partnerRegister);
router.post('/resubmit-kyc', protect, resubmitKyc);
router.get('/kyc-documents/:userId/:docId/download', protect, downloadKycDocument);
router.get('/storage-status', protect, getStorageStatus);
router.get('/documents', protect, listStoredDocuments);
router.get('/documents/:id/download', protect, downloadStoredDocument);
router.post('/upload-media', protect, uploadMediaToS3);
router.get('/media/*', serveMediaFromS3);
router.post('/login', authLimiter, login);
router.post('/login/user', authLimiter, login);
router.post('/login/organizer', authLimiter, loginOrganizer);
router.post('/login/vendor', authLimiter, loginVendor);
router.post('/login/staff', authLimiter, loginStaff);
router.post('/login/admin', authLimiter, loginSuperAdmin);
router.get('/staff/invite/:token', otpLimiter, getStaffInviteInfo);
router.post('/staff/activate', authLimiter, activateStaffInvite);
router.post('/forgot-password', otpLimiter, forgotPassword);
router.post('/verify-reset-otp', otpLimiter, verifyResetOtp);
router.post('/reset-password', otpLimiter, resetPassword);
router.post('/refresh', refresh);
router.post('/logout', optionalAuth, logout);
router.get('/me', protect, getMe);
router.patch('/profile', protect, updateProfile);

export default router;
