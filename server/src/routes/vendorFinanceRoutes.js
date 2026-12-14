import { Router } from 'express';
import {
  getVendorFinanceDashboard,
  updateVendorBankProfile,
  createVendorCheckoutOrder,
  verifyVendorCheckoutPayment,
  failVendorCheckoutPayment,
  getVendorTransactionDetail,
  requestVendorPayoutEndpoint,
  exportVendorFinancialReport,
  adminGetVendorFinanceOverview,
  adminUpsertCommissionRule,
  adminDeleteCommissionRule,
  adminToggleVendorPayoutEligibility,
  adminVerifyVendorBankProfile,
  adminProcessVendorPayout,
  adminIssueVendorRefund,
  adminUpdateDisputeStatus
} from '../controllers/vendorFinanceController.js';
import { protect, authorize, requireVerifiedPartner } from '../middleware/auth.js';
import { ROLES } from '../constants/roles.js';

const router = Router();

// Vendor Financial Dashboard & Settlements (Vendor own data or Super Admin)
router.get(
  '/dashboard',
  protect,
  authorize(ROLES.VENDOR, ROLES.SUPER_ADMIN),
  requireVerifiedPartner,
  getVendorFinanceDashboard
);
router.get(
  '/export',
  protect,
  authorize(ROLES.VENDOR, ROLES.SUPER_ADMIN),
  requireVerifiedPartner,
  exportVendorFinancialReport
);
router.put(
  '/bank-profile',
  protect,
  authorize(ROLES.VENDOR, ROLES.SUPER_ADMIN),
  requireVerifiedPartner,
  updateVendorBankProfile
);
router.post(
  '/payouts/request',
  protect,
  authorize(ROLES.VENDOR, ROLES.SUPER_ADMIN),
  requireVerifiedPartner,
  requestVendorPayoutEndpoint
);

// Vendor Service/Order Payment Processing (Customer / Organizer / Admin)
router.post('/payments/create-order', protect, createVendorCheckoutOrder);
router.post('/payments/verify', protect, verifyVendorCheckoutPayment);
router.post('/payments/:id/fail', protect, failVendorCheckoutPayment);
router.get('/transactions/:id', protect, getVendorTransactionDetail);

// Super Admin Financial Governance, Commission Hierarchy, Payouts & Refunds
router.get('/admin/overview', protect, authorize(ROLES.SUPER_ADMIN), adminGetVendorFinanceOverview);
router.put('/admin/commission-rules', protect, authorize(ROLES.SUPER_ADMIN), adminUpsertCommissionRule);
router.delete('/admin/commission-rules/:ruleId', protect, authorize(ROLES.SUPER_ADMIN), adminDeleteCommissionRule);
router.patch(
  '/admin/vendors/:vendorId/payout-eligibility',
  protect,
  authorize(ROLES.SUPER_ADMIN),
  adminToggleVendorPayoutEligibility
);
router.patch(
  '/admin/vendors/:vendorId/verify-bank',
  protect,
  authorize(ROLES.SUPER_ADMIN),
  adminVerifyVendorBankProfile
);
router.post('/admin/payouts/:payoutId/action', protect, authorize(ROLES.SUPER_ADMIN), adminProcessVendorPayout);
router.post('/admin/transactions/:id/refund', protect, authorize(ROLES.SUPER_ADMIN), adminIssueVendorRefund);
router.patch('/admin/refunds/:refundId/dispute', protect, authorize(ROLES.SUPER_ADMIN), adminUpdateDisputeStatus);

export default router;
