import { Router } from 'express';
import {
  createPaymentOrder,
  verifyPaymentOrder,
  failPaymentOrder,
  checkoutAndPay,
  getMyPayments,
  adminGetAllPayments,
  adminRefundPayment,
  getOrganizerTreasury,
  getOrganizerCollectionReport,
  requestOrganizerPayout,
  handleRazorpayWebhook
} from '../controllers/paymentController.js';
import { protect, authorize, requireVerifiedPartner } from '../middleware/auth.js';
import { ROLES } from '../constants/roles.js';

const router = Router();

router.post('/webhook', handleRazorpayWebhook);
router.post('/create-order', protect, createPaymentOrder);
router.post('/verify', protect, verifyPaymentOrder);
router.post('/:id/fail', protect, failPaymentOrder);
router.post('/checkout', protect, checkoutAndPay);
router.get('/my', protect, getMyPayments);
router.get('/organizer/treasury', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, getOrganizerTreasury);
router.get('/organizer/collections', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, getOrganizerCollectionReport);
router.post('/organizer/request-payout', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, requestOrganizerPayout);
router.get('/admin/all', protect, authorize(ROLES.SUPER_ADMIN), adminGetAllPayments);
router.post('/admin/:id/refund', protect, authorize(ROLES.SUPER_ADMIN), adminRefundPayment);

export default router;
