import { Router } from 'express';
import {
  listEvents,
  getEvent,
  createEvent,
  updateEvent,
  deleteEvent,
  toggleBookmark,
  broadcastAnnouncement,
  getOrganizerAnalytics,
  validateEventPromoCode,
  listEventCoupons,
  addOrUpdatePromoCode,
  deleteEventPromoCode,
  joinEventWaitlist
} from '../controllers/eventController.js';
import { protect, optionalAuth, authorize, requireVerifiedPartner } from '../middleware/auth.js';
import { ROLES } from '../constants/roles.js';

const router = Router();

router.get('/', optionalAuth, listEvents);
router.get('/analytics/summary', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, getOrganizerAnalytics);
router.get('/:idOrSlug', optionalAuth, getEvent);
router.post('/', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, createEvent);
router.put('/:id', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, updateEvent);
router.patch('/:id', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, updateEvent);
router.delete('/:id', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, deleteEvent);
router.post('/:id/bookmark', protect, toggleBookmark);
router.post('/:id/promo-validate', protect, validateEventPromoCode);
router.get('/:id/promos', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, listEventCoupons);
router.post('/:id/promos', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, addOrUpdatePromoCode);
router.patch('/:id/promos/:code', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, addOrUpdatePromoCode);
router.delete('/:id/promos/:code', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, deleteEventPromoCode);
router.post('/:id/waitlist', protect, joinEventWaitlist);
router.post('/:id/announce', protect, authorize(ROLES.ORGANIZER, ROLES.SUPER_ADMIN), requireVerifiedPartner, broadcastAnnouncement);

export default router;
