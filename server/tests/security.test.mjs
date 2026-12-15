import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  safeEqualStrings,
  escapeRegex,
  createSafeSearchRegex,
  resolveSafeStoragePath,
  isValidMinPassword,
  ensureMinLengthPassword,
  encodeOtpForStorage,
  verifyOtpAgainstStored
} from '../src/utils/security.js';
import { ApiError } from '../src/middleware/errorHandler.js';
import { signQrPayload, verifyQrPayload } from '../src/services/qrService.js';
import { validateAndDecodeUpload } from '../src/services/documentStorageService.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { sendGroundStaffWelcomeEmail, buildGroundStaffWelcomeEmail } from '../src/services/emailService.js';
import { resolveClientBaseUrl } from '../src/config/env.js';
import { copilotChat } from '../src/services/aiService.js';
import {
  getProposalWindowState,
  assertProposalWindowOpen,
  validateAndResolveProposalWindow
} from '../src/utils/proposalWindow.js';
import {
  buildPartnerPlanSubdoc,
  calculatePlanUpgradeQuote,
  getEffectivePartnerPrivileges
} from '../src/utils/partnerPlans.js';
import {
  normalizeEventPromos,
  computePromoDiscount,
  findAndValidatePromoRule,
  hasUserRedeemedPromo,
  serializeEventPromosForClient
} from '../src/utils/promoHelper.js';
import {
  verifyOrganizerIdentityMatch,
  computeBulkPricing,
  normalizeBulkDelegates
} from '../src/utils/bulkTicketHelper.js';
import { generateOrganizerId } from '../src/models/User.js';
import {
  getEventLifecycle,
  hasEventBeenPublished,
  getPublishStatus,
  isEventLiveNow,
  hasEventEnded,
  assertEventOpenForRegistration
} from '../src/utils/eventLifecycle.js';
import {
  toPaise,
  fromPaise,
  percentToBps,
  applyBpsHalfUp,
  resolveCommissionRulePriority,
  computeVendorTransactionBreakdown,
  computeProportionalRefundSplit,
  sanitizeCardMeta,
  computeNetLedgerBalances
} from '../src/utils/vendorFinance.js';
import {
  generateEmailVerificationToken,
  verifyEmailVerificationToken
} from '../src/services/tokenService.js';
import {
  assertOrganizerOwnsEvent,
  enforceOrganizerAssignedVenue
} from '../src/utils/organizerIsolation.js';
import { Event } from '../src/models/Event.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test('safeEqualStrings compares digests in constant time and rejects invalid/unequal inputs', () => {
  assert.equal(safeEqualStrings('abcdef123456', 'abcdef123456'), true);
  assert.equal(safeEqualStrings('abcdef123456', 'abcdef123457'), false);
  assert.equal(safeEqualStrings('short', 'longer_secret'), false);
  assert.equal(safeEqualStrings('', ''), false);
  assert.equal(safeEqualStrings(null, 'abc'), false);
});

test('escapeRegex and createSafeSearchRegex neutralize ReDoS payloads and bound length', () => {
  const malicious = '(a+)+$^[.*]?\\';
  const rx = createSafeSearchRegex(malicious);
  assert.ok(rx instanceof RegExp);
  assert.equal(rx.test('(a+)+$^[.*]?\\'), true);
  assert.equal(rx.test('aaaaaaaaaaaaaaaaaaaaa!'), false);

  const huge = 'x'.repeat(300);
  assert.equal(escapeRegex(huge, 80).length, 80);
  assert.equal(createSafeSearchRegex('   '), null);
});

test('resolveSafeStoragePath blocks traversal, null bytes, leading slashes, and .meta.json leaks', () => {
  const root = path.resolve(__dirname, '../storage/s3-assets');
  const valid = resolveSafeStoragePath(root, 'event-covers/user123/cover.jpg');
  assert.ok(valid.startsWith(`${root}${path.sep}`));

  for (const bad of ['../../.env', '../encrypted-kyc/secret.enc', '/etc/passwd', 'a/b\0.jpg', 'cover.jpg.meta.json', '..\\..\\package.json']) {
    assert.throws(() => resolveSafeStoragePath(root, bad), /Invalid|traversal/i, `Must block ${bad}`);
  }
});

test('QR payload HMAC signing rejects tampered payloads', () => {
  const payload = signQrPayload({
    ticketCode: 'AETH-12AB-34CD',
    eventId: '65f000000000000000000001',
    attendeeId: '65f000000000000000000002',
    tierName: 'VIP'
  });

  const ok = verifyQrPayload(payload);
  assert.equal(ok?.ticketCode, 'AETH-12AB-34CD');
  assert.equal(ok?.verifiedSignature, true);

  const decoded = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'));
  decoded.data = decoded.data.replace('VIP', 'HACKED');
  const tampered = Buffer.from(JSON.stringify(decoded)).toString('base64');
  assert.equal(verifyQrPayload(tampered), null);
});

test('validateAndDecodeUpload enforces 1 MB cap and magic-byte mime checks', () => {
  const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const ok = validateAndDecodeUpload({ fileContentBase64: tinyPng, mimeType: 'image/png', fileName: 'logo.png' });
  assert.equal(ok.resolvedMime, 'image/png');

  const fakeExe = Buffer.from('MZfake-binary-executable').toString('base64');
  assert.throws(
    () => validateAndDecodeUpload({ fileContentBase64: fakeExe, mimeType: 'application/x-msdownload', fileName: 'bad.exe' }),
    /Unsupported file format/
  );

  const tooLarge = Buffer.alloc(1024 * 1024 + 50, 0x25).toString('base64');
  assert.throws(
    () => validateAndDecodeUpload({ fileContentBase64: tooLarge, mimeType: 'application/pdf', fileName: 'huge.pdf' }),
    /1 MB maximum/
  );
});

test('errorHandler masks internal 500 error details when NODE_ENV=production', () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const prevConsoleError = console.error;
  console.error = () => {};

  let statusSeen = 0;
  let bodySeen = null;
  const mockRes = {
    status(code) {
      statusSeen = code;
      return this;
    },
    json(payload) {
      bodySeen = payload;
    }
  };

  try {
    errorHandler(new Error('mongodb://internal:secret@cluster/db connection failed'), {}, mockRes, () => {});
    assert.equal(statusSeen, 500);
    assert.equal(bodySeen?.message, 'Internal Server Error');
  } finally {
    console.error = prevConsoleError;
    process.env.NODE_ENV = prevEnv;
  }
});

test('sendGroundStaffWelcomeEmail renders clean template safely escaping HTML inputs without plaintext passwords', async () => {
  const prevEnv = process.env.NODE_ENV;
  const prevLogs = console.log;
  process.env.NODE_ENV = 'test';
  console.log = () => {};
  try {
    const params = {
      to: 'crew@eventra.in',
      name: '<script>alert(1)</script>Crew',
      employerName: 'Meridian Live',
      employeeCode: 'EMP-9001',
      eventTitle: 'Mumbai Design Gala',
      eventVenue: 'Jio World Convention Centre, Mumbai',
      staffRole: 'Box Office / Manual Counter',
      assignedGate: 'Counter 2',
      shiftStart: '09:00',
      shiftEnd: '18:00',
      permissions: ['on_location_booking', 'cash_collection', 'qr_verification'],
      counterNotes: 'Verify photo ID <b>strictly</b>',
      customMessage: 'Welcome onboard',
      inviteToken: 'secure_invite_token_xyz_123456',
      isNewAccount: true
    };
    const built = buildGroundStaffWelcomeEmail(params);
    assert.ok(built.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;Crew'));
    assert.ok(!built.html.includes('<script>alert(1)</script>'));
    assert.ok(built.html.includes('/staff-portal/login'));
    assert.ok(built.html.includes('/staff-portal/activate?token=secure_invite_token_xyz_123456'));
    assert.ok(built.html.includes('EMP-9001'));
    assert.ok(!built.html.toLowerCase().includes('temporary password'));

    const res = await sendGroundStaffWelcomeEmail(params);
    assert.equal(res.sent, true);
    assert.equal(res.mode, 'local_preview');

    // Live Vercel origin resolution & staff invitation link formatting
    assert.equal(
      resolveClientBaseUrl({ headers: { origin: 'https://eventra-india-six.vercel.app' } }),
      'https://eventra-india-six.vercel.app'
    );
    const prevVercel = process.env.VERCEL;
    const prevNodeEnv = process.env.NODE_ENV;
    const prevClientUrl = process.env.CLIENT_URL;
    const prevLiveClientUrl = process.env.LIVE_CLIENT_URL;
    const prevVercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL;
    const prevVercelUrl = process.env.VERCEL_URL;
    try {
      process.env.NODE_ENV = 'development';
      delete process.env.VERCEL;
      process.env.CLIENT_URL = 'http://localhost:5173';
      delete process.env.LIVE_CLIENT_URL;
      delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
      delete process.env.VERCEL_URL;
      assert.equal(
        resolveClientBaseUrl({ headers: { origin: 'http://localhost:5173', host: 'localhost:5050' } }),
        'https://eventra-india-six.vercel.app'
      );
      const devBuilt = buildGroundStaffWelcomeEmail(params);
      assert.ok(devBuilt.html.includes('https://eventra-india-six.vercel.app/staff-portal/login'));
      assert.ok(
        devBuilt.html.includes(
          'https://eventra-india-six.vercel.app/staff-portal/activate?token=secure_invite_token_xyz_123456'
        )
      );
      assert.ok(!devBuilt.html.includes('localhost'));
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL; else process.env.VERCEL = prevVercel;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevNodeEnv;
      if (prevClientUrl === undefined) delete process.env.CLIENT_URL; else process.env.CLIENT_URL = prevClientUrl;
      if (prevLiveClientUrl === undefined) delete process.env.LIVE_CLIENT_URL; else process.env.LIVE_CLIENT_URL = prevLiveClientUrl;
      if (prevVercelProd === undefined) delete process.env.VERCEL_PROJECT_PRODUCTION_URL; else process.env.VERCEL_PROJECT_PRODUCTION_URL = prevVercelProd;
      if (prevVercelUrl === undefined) delete process.env.VERCEL_URL; else process.env.VERCEL_URL = prevVercelUrl;
    }

    const liveBuilt = buildGroundStaffWelcomeEmail({
      ...params,
      clientBaseUrl: 'https://eventra-india-six.vercel.app'
    });
    assert.ok(liveBuilt.html.includes('https://eventra-india-six.vercel.app/staff-portal/login'));
    assert.ok(
      liveBuilt.html.includes(
        'https://eventra-india-six.vercel.app/staff-portal/activate?token=secure_invite_token_xyz_123456'
      )
    );
    assert.ok(!liveBuilt.html.includes('localhost'));
  } finally {
    console.log = prevLogs;
    process.env.NODE_ENV = prevEnv;
  }
});

test('partnerPlans enforces privileges and charges only remaining differential amount on upgrade', () => {
  const mockConfig = {
    gstRatePercent: 18,
    ticketPlatformCommissionPercent: 5,
    vendorFacilitationFeePercent: 4,
    organizerPlans: [
      { key: 'starter', name: 'Starter Studio', price: 4999, billingCycle: 'monthly', commissionPercent: 5, maxEvents: 3, maxStaffPerEvent: 4, features: ['Starter'] },
      { key: 'pro', name: 'Pro Operations', price: 14999, billingCycle: 'monthly', commissionPercent: 3, maxEvents: 25, maxStaffPerEvent: 25, features: ['Pro'] },
      { key: 'enterprise', name: 'Enterprise Summit', price: 39999, billingCycle: 'monthly', commissionPercent: 1.5, maxEvents: 999, maxStaffPerEvent: 200, features: ['Ent'] }
    ],
    vendorPlans: [
      { key: 'verified_listing', name: 'Verified Partner', price: 2999, billingCycle: 'quarterly', commissionPercent: 4, maxEvents: 10, maxStaffPerEvent: 2, features: ['Base'] },
      { key: 'featured_partner', name: 'Featured National Partner', price: 9999, billingCycle: 'quarterly', commissionPercent: 2, maxEvents: 100, maxStaffPerEvent: 10, features: ['Featured'] }
    ]
  };

  const pendingOrgUser = {
    role: 'organizer',
    partnerPlan: buildPartnerPlanSubdoc(mockConfig.organizerPlans[0], { status: 'pending_payment', pricePaid: 0 })
  };
  const initialQuote = calculatePlanUpgradeQuote({
    user: pendingOrgUser,
    targetPlan: mockConfig.organizerPlans[0],
    config: mockConfig
  });
  assert.equal(initialQuote.isUpgrade, false);
  assert.equal(initialQuote.creditedAmount, 0);
  assert.equal(initialQuote.remainingSubtotal, 4999);

  const orgUser = {
    role: 'organizer',
    partnerPlan: buildPartnerPlanSubdoc(mockConfig.organizerPlans[0])
  };
  const privs = getEffectivePartnerPrivileges(orgUser, mockConfig);
  assert.equal(privs.planKey, 'starter');
  assert.equal(privs.commissionPercent, 5);
  assert.equal(privs.maxEvents, 3);
  assert.equal(privs.maxStaffPerEvent, 4);

  const quote = calculatePlanUpgradeQuote({
    user: orgUser,
    targetPlan: mockConfig.organizerPlans[1],
    config: mockConfig
  });
  assert.equal(quote.isUpgrade, true);
  assert.equal(quote.creditedAmount, 4999);
  assert.equal(quote.remainingSubtotal, 10000);
  assert.equal(quote.taxAmount, 1800);
  assert.equal(quote.totalPayable, 11800);

  assert.throws(
    () => calculatePlanUpgradeQuote({ user: orgUser, targetPlan: mockConfig.organizerPlans[0], config: mockConfig }),
    /already active/
  );

  // Vendors have zero subscription fees and commission is controlled exclusively by Super Admin config
  const vendorPrivs = getEffectivePartnerPrivileges({ role: 'vendor' }, { ...mockConfig, vendorFacilitationFeePercent: 6.5 });
  assert.equal(vendorPrivs.basePrice, 0);
  assert.equal(vendorPrivs.pricePaid, 0);
  assert.equal(vendorPrivs.commissionPercent, 6.5);
  assert.equal(vendorPrivs.maxEvents, 9999);
  assert.throws(
    () => calculatePlanUpgradeQuote({ user: { role: 'vendor' }, targetPlan: mockConfig.organizerPlans[0], config: mockConfig }),
    /₹0 subscription fees/
  );
});

test('minimum 6-character password validator allows letters, numbers, and special characters', () => {
  assert.equal(isValidMinPassword('482910'), true);
  assert.equal(isValidMinPassword('Pass@123!'), true);
  assert.equal(isValidMinPassword('abc#99'), true);
  for (const bad of ['12345', 'a@1b!', 'short', '', null, undefined]) {
    assert.equal(isValidMinPassword(bad), false, `Must reject ${bad}`);
    assert.throws(() => ensureMinLengthPassword(bad, ApiError), /at least 6 characters/);
  }
});

test('promoHelper isolates event-specific coupons, validates percentage/fixed rules, and enforces per-user limits', () => {
  const promos = normalizeEventPromos([{ code: 'CUSTOM25', discountPercent: 25 }]);
  assert.equal(promos.length, 1);
  assert.equal(promos[0].code, 'CUSTOM25');
  assert.equal(promos[0].discountType, 'percentage');
  assert.equal(promos[0].discountValue, 25);

  const mockEvent = {
    promoCodes: [
      { code: 'INDIA20', discountType: 'percentage', discountValue: 20, discountPercent: 20, maxDiscountAmount: 300, minBookingAmount: 500, maxUses: 10, usedCount: 2, usedBy: ['user_1'], perUserLimit: 1, active: true },
      { code: 'FLAT250', discountType: 'fixed', discountValue: 250, discountPercent: 0, maxUses: 10, usedCount: 0, active: true },
      { code: 'PAUSED10', discountPercent: 10, maxUses: 10, usedCount: 0, active: false },
      { code: 'FULL5', discountPercent: 5, maxUses: 1, usedCount: 1, active: true },
      { code: 'OLD5', discountPercent: 5, maxUses: 10, usedCount: 0, expiresAt: new Date(Date.now() - 60000), active: true }
    ]
  };

  const valid = findAndValidatePromoRule(mockEvent, ' india20 ', { subtotal: 2000 });
  assert.equal(valid.cleanCode, 'INDIA20');
  assert.equal(valid.discountPercent, 20);
  assert.equal(valid.remainingUses, 8);
  assert.equal(valid.calculatedDiscount, 300);

  const flatValid = findAndValidatePromoRule(mockEvent, 'flat250', { subtotal: 1000 });
  assert.equal(flatValid.calculatedDiscount, 250);
  assert.equal(computePromoDiscount({ discountType: 'fixed', discountValue: 250 }, 150), 150);

  assert.throws(() => findAndValidatePromoRule(mockEvent, 'india20', { subtotal: 300 }), /minimum booking amount/i);
  assert.throws(() => findAndValidatePromoRule(mockEvent, 'NOPE'), /not valid for this event/);
  assert.throws(() => findAndValidatePromoRule(mockEvent, 'PAUSED10'), /no longer active/);
  assert.throws(() => findAndValidatePromoRule(mockEvent, 'FULL5'), /redemption cap/);
  assert.throws(() => findAndValidatePromoRule(mockEvent, 'OLD5'), /expired/);

  assert.equal(
    hasUserRedeemedPromo({ promo: mockEvent.promoCodes[0], cleanCode: 'INDIA20', userId: 'user_1' }),
    true
  );
  assert.equal(
    hasUserRedeemedPromo({
      promo: { code: 'INDIA20', usedBy: [] },
      cleanCode: 'INDIA20',
      userId: 'user_2',
      userTickets: [{ promoCode: 'INDIA20', status: 'confirmed' }]
    }),
    true
  );
  assert.equal(
    hasUserRedeemedPromo({
      promo: { code: 'INDIA20', usedBy: [] },
      cleanCode: 'INDIA20',
      userId: 'user_2',
      userPayments: [{ promoCode: 'INDIA20', paymentStatus: 'pending', createdAt: new Date() }]
    }),
    true
  );
  assert.equal(
    hasUserRedeemedPromo({
      promo: { code: 'INDIA20', usedBy: [] },
      cleanCode: 'INDIA20',
      userId: 'user_2',
      userTickets: [{ promoCode: 'INDIA20', status: 'cancelled' }],
      userPayments: [{ promoCode: 'INDIA20', paymentStatus: 'failed', createdAt: new Date() }]
    }),
    false
  );

  const clientList = serializeEventPromosForClient(mockEvent.promoCodes, new Set(['INDIA20']));
  assert.equal(clientList[0].alreadyUsed, true);
  assert.equal('usedBy' in clientList[0], false);
  assert.equal('redemptions' in clientList[0], false);
  assert.equal(clientList[1].alreadyUsed, false);
});

test('bulkTicketHelper verifies Organizer ID ownership, pricing, UPI cap, and delegate roster normalization', () => {
  const genId = generateOrganizerId();
  assert.match(genId, /^ORG-[A-F0-9]{6}$/);

  const targetOrg = { _id: 'org_1', role: 'organizer', organizerId: 'ORG-EVN101', status: 'active' };
  const verifiedCode = verifyOrganizerIdentityMatch({
    suppliedOrganizerId: 'org-evn101',
    actingUser: { _id: 'org_1', role: 'organizer' },
    targetOrganizer: targetOrg
  });
  assert.equal(verifiedCode, 'ORG-EVN101');

  assert.throws(
    () =>
      verifyOrganizerIdentityMatch({
        suppliedOrganizerId: 'ORG-EVN101',
        actingUser: { _id: 'org_other', role: 'organizer' },
        targetOrganizer: targetOrg
      }),
    /own Organizer ID/
  );
  assert.throws(
    () =>
      verifyOrganizerIdentityMatch({
        suppliedOrganizerId: 'ORG-WRONG',
        actingUser: { _id: 'org_1', role: 'organizer' },
        targetOrganizer: targetOrg
      }),
    /does not match/
  );

  const corpPricing = computeBulkPricing({
    unitPrice: 2500,
    quantity: 50,
    bulkDiscountPercent: 20,
    collectionMode: 'corporate_invoice'
  });
  assert.equal(corpPricing.grossSubtotal, 125000);
  assert.equal(corpPricing.discountAmount, 25000);
  assert.equal(corpPricing.netSubtotal, 100000);

  assert.throws(
    () =>
      computeBulkPricing({
        unitPrice: 3000,
        quantity: 40,
        bulkDiscountPercent: 0,
        collectionMode: 'upi_direct'
      }),
    /NPCI UPI limit/
  );

  const roster = normalizeBulkDelegates({
    quantity: 3,
    delegates: [{ fullName: 'Aarav Mehta', email: 'AARAV@ACME.IN' }],
    groupName: 'Acme India',
    contactPhone: '+91 9820011111'
  });
  assert.equal(roster.length, 3);
  assert.equal(roster[0].fullName, 'Aarav Mehta');
  assert.equal(roster[0].email, 'aarav@acme.in');
  assert.equal(roster[1].fullName, 'Acme India #2');
  assert.equal(roster[2].phone, '+91 9820011111');
});

test('eventLifecycle strictly separates upcoming registration, live-only polls, and ended expiration states', () => {
  const now = Date.now();
  const upcoming = {
    status: 'published',
    startDate: new Date(now + 8 * 3600_000),
    endDate: new Date(now + 12 * 3600_000)
  };
  const withinCutoff = {
    status: 'published',
    startDate: new Date(now + 3 * 3600_000),
    endDate: new Date(now + 7 * 3600_000)
  };
  const live = {
    status: 'published',
    startDate: new Date(now - 1800_000),
    endDate: new Date(now + 1800_000)
  };
  const ended = {
    status: 'live',
    startDate: new Date(now - 7200_000),
    endDate: new Date(now)
  };
  const cancelled = {
    status: 'cancelled',
    startDate: new Date(now - 1800_000),
    endDate: new Date(now + 1800_000)
  };
  const draft = {
    status: 'draft',
    startDate: new Date(now - 1800_000),
    endDate: new Date(now + 1800_000)
  };

  assert.equal(getEventLifecycle(upcoming, now).canRegister, true);
  assert.equal(isEventLiveNow(upcoming, now), false);
  assert.equal(hasEventEnded(upcoming, now), false);
  assert.doesNotThrow(() => assertEventOpenForRegistration(upcoming, ApiError, now));

  // Bookings MUST close strictly 6 hours before scheduled event start
  assert.equal(getEventLifecycle(withinCutoff, now).phase, 'cutoff');
  assert.equal(getEventLifecycle(withinCutoff, now).canRegister, false);
  assert.throws(() => assertEventOpenForRegistration(withinCutoff, ApiError, now), /6 hours/);

  assert.equal(getEventLifecycle(live, now).phase, 'live');
  assert.equal(getEventLifecycle(live, now).canRegister, false);
  assert.equal(isEventLiveNow(live, now), true);
  assert.throws(() => assertEventOpenForRegistration(live, ApiError, now), /already started/);

  assert.equal(getEventLifecycle(ended, now).phase, 'ended');
  assert.equal(hasEventEnded(ended, now), true);
  assert.equal(isEventLiveNow(ended, now), false);
  assert.throws(() => assertEventOpenForRegistration(ended, ApiError, now), /already ended/);

  assert.equal(isEventLiveNow(cancelled, now), false);
  assert.throws(() => assertEventOpenForRegistration(cancelled, ApiError, now), /cancelled/);

  assert.equal(isEventLiveNow(draft, now), false);
  assert.throws(() => assertEventOpenForRegistration(draft, ApiError, now), /draft/);
});

test('registration email verification token enforces exact email and rejects wrong email or tampered token', () => {
  const tok = generateEmailVerificationToken('Riya@Eventra.in', 'organizer');
  const decoded = verifyEmailVerificationToken(tok, 'riya@eventra.in');
  assert.equal(decoded.email, 'riya@eventra.in');
  assert.equal(decoded.type, 'registration_email_verified');

  assert.throws(() => verifyEmailVerificationToken(tok, 'attacker@eventra.in'));
  assert.throws(() => verifyEmailVerificationToken(`${tok}tamper`, 'riya@eventra.in'));
});

test('event publish lifecycle distinguishes draft, future scheduled, and reached scheduled/published states', () => {
  const now = Date.now();
  const draft = { status: 'draft', startDate: new Date(now + 86_400_000), endDate: new Date(now + 172_800_000) };
  const futureScheduled = {
    status: 'scheduled',
    publishedAt: new Date(now + 3_600_000),
    startDate: new Date(now + 86_400_000),
    endDate: new Date(now + 172_800_000)
  };
  const dueScheduled = {
    status: 'scheduled',
    publishedAt: new Date(now - 5_000),
    startDate: new Date(now + 86_400_000),
    endDate: new Date(now + 172_800_000)
  };
  const published = {
    status: 'published',
    publishedAt: new Date(now - 60_000),
    startDate: new Date(now + 86_400_000),
    endDate: new Date(now + 172_800_000)
  };

  assert.equal(getPublishStatus(draft, now), 'draft');
  assert.equal(hasEventBeenPublished(draft, now), false);
  assert.equal(getEventLifecycle(draft, now).canEdit, true);
  assert.equal(getEventLifecycle(draft, now).canRegister, false);

  assert.equal(getPublishStatus(futureScheduled, now), 'scheduled');
  assert.equal(hasEventBeenPublished(futureScheduled, now), false);
  assert.equal(getEventLifecycle(futureScheduled, now).canEdit, true);
  assert.equal(getEventLifecycle(futureScheduled, now).canRegister, false);

  assert.equal(getPublishStatus(dueScheduled, now), 'published');
  assert.equal(hasEventBeenPublished(dueScheduled, now), true);
  assert.equal(getEventLifecycle(dueScheduled, now).canEdit, false);
  assert.equal(getEventLifecycle(dueScheduled, now).canRegister, true);

  assert.equal(getPublishStatus(published, now), 'published');
  assert.equal(hasEventBeenPublished(published, now), true);
  assert.equal(getEventLifecycle(published, now).canEdit, false);
});

test('organizerIsolation strictly isolates events, organisations, and locked venues', () => {
  const orgA = {
    _id: 'org_a_id',
    role: 'organizer',
    name: 'Rohan Kulkarni',
    organization: 'Meridian Live India',
    assignedVenue: {
      name: 'Bengaluru International Exhibition Centre (BIEC)',
      city: 'Bengaluru',
      address: '10th Mile, Tumkur Road, Bengaluru'
    }
  };
  const orgB = {
    _id: 'org_b_id',
    role: 'organizer',
    name: 'Nikhil Deshpande',
    organization: 'BKC Live Arts & Culture'
  };

  const eventOwnedByA = {
    _id: 'ev_1',
    organizer: { _id: 'org_a_id', organization: 'Meridian Live India' }
  };
  const eventOwnedByB = {
    _id: 'ev_2',
    organizer: { _id: 'org_b_id', organization: 'BKC Live Arts & Culture' }
  };

  assert.doesNotThrow(() => assertOrganizerOwnsEvent(orgA, eventOwnedByA, 'manage coupons'));
  assert.throws(() => assertOrganizerOwnsEvent(orgA, eventOwnedByB, 'manage coupons'), /Organisation isolation enforced/);
  assert.throws(() => assertOrganizerOwnsEvent(orgB, eventOwnedByA, 'verify passes'), /Organisation isolation enforced/);
  assert.doesNotThrow(() => assertOrganizerOwnsEvent({ _id: 'adm_1', role: 'super_admin' }, eventOwnedByB, 'audit'));

  // Locked venue accepts matching venue (or auto-fills omitted venue) and blocks different venues
  const autoFilled = enforceOrganizerAssignedVenue(orgA, 'in-person', {});
  assert.equal(autoFilled.name, 'Bengaluru International Exhibition Centre (BIEC)');
  assert.equal(autoFilled.city, 'Bengaluru');

  assert.throws(
    () => enforceOrganizerAssignedVenue(orgA, 'in-person', { name: 'Jio World Garden, BKC', city: 'Mumbai' }),
    /Organisation venue isolation enforced/
  );
  assert.throws(
    () => enforceOrganizerAssignedVenue(orgA, 'in-person', { name: 'Bengaluru International Exhibition Centre (BIEC)', city: 'Pune' }),
    /Organisation venue isolation enforced/
  );
  assert.deepEqual(Event.schema.path('mode').enumValues, ['in-person']);
  assert.deepEqual(Event.schema.path('category').enumValues, []);
});

test('AI problem-solving engine returns real context events, vendor payout direction, and refund troubleshooting', async () => {
  const realEvents = [
    {
      title: 'Kochi Robotics & Drone Expo',
      category: 'Robotics & Hardware',
      city: 'Kochi',
      startDate: new Date(Date.now() + 5 * 86400_000).toISOString(),
      activePromoCodes: ['ROBO15'],
      tiers: [{ name: 'Delegate', priceINR: 1499, remaining: 42 }]
    }
  ];

  const eventRes = await copilotChat({
    message: 'Show robotics events in Kochi',
    user: { role: 'attendee', name: 'Asha' },
    contextSummary: { totalEvents: 1, activeEvents: realEvents }
  });
  assert.match(eventRes.reply, /Kochi Robotics & Drone Expo/);
  assert.doesNotMatch(eventRes.reply, /Mumbai Philharmonic Live in Concert/);

  const vendorRes = await copilotChat({
    message: 'Who pays whom in vendor contracts?',
    user: { role: 'vendor', name: 'Meera' },
    contextSummary: {
      totalEvents: 1,
      activeEvents: realEvents,
      myContractsSummary: { openMarketRfps: 2, assignedPendingAcceptance: 1, clearedPayoutTotalINR: 71280 }
    }
  });
  assert.match(vendorRes.reply, /Organisers? pays? you/i);
  assert.match(vendorRes.reply, /71,280/);
});

test('proposalWindow enforces organiser-configured dedicated start and closing time for both vendor bids and organiser acceptance', () => {
  const now = Date.now();
  const futureEvent = { status: 'published', endDate: new Date(now + 10 * 86400_000) };

  const validWin = validateAndResolveProposalWindow(
    {
      proposalOpensAt: new Date(now - 3600_000).toISOString(),
      proposalDeadline: new Date(now + 3 * 86400_000).toISOString(),
      event: futureEvent,
      nowMs: now
    },
    ApiError
  );
  assert.ok(validWin.proposalOpensAt instanceof Date);
  assert.ok(validWin.proposalDeadline instanceof Date);

  assert.throws(
    () =>
      validateAndResolveProposalWindow(
        {
          proposalOpensAt: new Date(now + 5 * 86400_000).toISOString(),
          proposalDeadline: new Date(now + 2 * 86400_000).toISOString(),
          event: futureEvent,
          nowMs: now
        },
        ApiError
      ),
    /strictly after the opening time/
  );

  assert.throws(
    () =>
      validateAndResolveProposalWindow(
        {
          proposalOpensAt: new Date(now).toISOString(),
          proposalDeadline: new Date(now + 15 * 86400_000).toISOString(),
          event: futureEvent,
          nowMs: now
        },
        ApiError
      ),
    /beyond the event closing/
  );

  const upcomingRfp = {
    proposalOpensAt: new Date(now + 3600_000),
    proposalDeadline: new Date(now + 2 * 86400_000),
    event: futureEvent
  };
  assert.equal(getProposalWindowState(upcomingRfp, now).state, 'upcoming');
  assert.throws(() => assertProposalWindowOpen(upcomingRfp, 'submit proposals', ApiError, now), /not open yet/);

  const closedRfp = {
    proposalOpensAt: new Date(now - 2 * 86400_000),
    proposalDeadline: new Date(now - 3600_000),
    event: futureEvent
  };
  assert.equal(getProposalWindowState(closedRfp, now).state, 'closed');
  assert.throws(() => assertProposalWindowOpen(closedRfp, 'accept or award proposals', ApiError, now), /closed on/i);

  const openRfp = {
    proposalOpensAt: new Date(now - 3600_000),
    proposalDeadline: new Date(now + 3600_000),
    event: futureEvent
  };
  assert.equal(getProposalWindowState(openRfp, now).state, 'open');
  assert.doesNotThrow(() => assertProposalWindowOpen(openRfp, 'accept or award proposals', ApiError, now));
});

test('OTP storage stores plain OTP in local/dev environments and SHA-256 hash in production', () => {
  const otp = '482910';

  const localStored = encodeOtpForStorage(otp, 'development');
  assert.equal(localStored, '482910', 'Local/dev OTP must be stored unhashed in DB');
  assert.equal(verifyOtpAgainstStored(otp, localStored, 'development'), true);
  assert.equal(verifyOtpAgainstStored('999999', localStored, 'development'), false);

  const testStored = encodeOtpForStorage(otp, 'test');
  assert.equal(testStored, '482910', 'Test env OTP must be stored unhashed in DB');

  const prodStored = encodeOtpForStorage(otp, 'production');
  assert.notEqual(prodStored, otp, 'Production OTP must never be stored in plain text');
  assert.equal(prodStored.length, 64, 'Production OTP must be SHA-256 hex digest');
  assert.equal(verifyOtpAgainstStored(otp, prodStored, 'production'), true);
  assert.equal(verifyOtpAgainstStored('999999', prodStored, 'production'), false);
});

test('vendorFinance handles exact paise arithmetic, commission priority (vendor > event > default), proportional refunds & ledger balance', () => {
  // 1. Exact minor-unit conversions without floating-point drift (0.1 + 0.2)
  assert.equal(toPaise(0.1) + toPaise(0.2), 30);
  assert.equal(fromPaise(199999), 1999.99);
  assert.equal(percentToBps(4.25), 425);
  assert.equal(applyBpsHalfUp(1005, 500), 50); // 1005 * 5% = 50.25 -> HALF_UP = 50
  assert.equal(applyBpsHalfUp(1010, 500), 51); // 1010 * 5% = 50.50 -> HALF_UP = 51

  // 2. Priority resolution: Vendor > Event > Platform Default
  const pConfig = { vendorCommissionType: 'percentage', vendorFacilitationFeePercent: 4 };
  const evRule = { _id: 'ev1', scope: 'event', commissionType: 'percentage', percentageRate: 6, percentageBps: 600, isActive: true };
  const venRule = { _id: 'ven1', scope: 'vendor', commissionType: 'fixed', fixedAmountPaise: 25000, isActive: true };

  assert.equal(resolveCommissionRulePriority({ vendorRule: venRule, eventRule: evRule, platformConfig: pConfig }).scope, 'vendor');
  assert.equal(resolveCommissionRulePriority({ vendorRule: null, eventRule: evRule, platformConfig: pConfig }).scope, 'event');
  assert.equal(resolveCommissionRulePriority({ vendorRule: null, eventRule: null, platformConfig: pConfig }).scope, 'platform_default');

  // 3. Exact gross = commission + gateway + vendorNet invariant for both percentage & fixed commission
  const pctSplit = computeVendorTransactionBreakdown({
    grossAmountPaise: 123450,
    rule: resolveCommissionRulePriority({ eventRule: evRule }),
    gatewayFeePercent: 2,
    taxRatePercent: 18
  });
  assert.equal(pctSplit.commissionAmountPaise + pctSplit.gatewayFeePaise + pctSplit.vendorNetAmountPaise, 123450);

  const fixedSplit = computeVendorTransactionBreakdown({
    grossAmountPaise: 123450,
    rule: resolveCommissionRulePriority({ vendorRule: venRule }),
    gatewayFeePercent: 2,
    taxRatePercent: 18
  });
  assert.equal(fixedSplit.commissionAmountPaise, 25000);
  assert.equal(fixedSplit.commissionAmountPaise + fixedSplit.gatewayFeePaise + fixedSplit.vendorNetAmountPaise, 123450);

  // 4. Multiple partial refunds reverse 100% of original split with zero 1-paisa drift
  const txState = {
    grossAmountPaise: pctSplit.grossAmountPaise,
    commissionAmountPaise: pctSplit.commissionAmountPaise,
    gatewayFeePaise: pctSplit.gatewayFeePaise,
    refundedAmountPaise: 0,
    reversedCommissionPaise: 0,
    reversedGatewayFeePaise: 0
  };
  const part1 = computeProportionalRefundSplit({ transaction: txState, refundAmountPaise: 40000 });
  assert.equal(part1.refundType, 'partial');
  assert.equal(part1.commissionReversedPaise + part1.gatewayFeeAdjustedPaise + part1.vendorNetReversalPaise, 40000);

  const part2 = computeProportionalRefundSplit({
    transaction: {
      ...txState,
      refundedAmountPaise: part1.newCumulativeRefundedPaise,
      reversedCommissionPaise: part1.commissionReversedPaise,
      reversedGatewayFeePaise: part1.gatewayFeeAdjustedPaise
    },
    refundAmountPaise: 123450 - 40000
  });
  assert.equal(part2.isFullyRefunded, true);
  assert.equal(part1.commissionReversedPaise + part2.commissionReversedPaise, pctSplit.commissionAmountPaise);
  assert.equal(part1.gatewayFeeAdjustedPaise + part2.gatewayFeeAdjustedPaise, pctSplit.gatewayFeePaise);

  // 5. Card metadata stripping & double-entry ledger balance algebra (capture -> payout -> post-payout refund recoverable debt)
  assert.deepEqual(sanitizeCardMeta({ cardLast4: '4532-1111-2222-9876', cardBrand: 'Visa' }), {
    cardLast4: '9876',
    cardBrand: 'Visa'
  });

  const ledgerBal = computeNetLedgerBalances([
    { account: 'PLATFORM_CLEARING', direction: 'DEBIT', amountPaise: 100000, entryType: 'PAYMENT_CAPTURE' },
    { account: 'PLATFORM_COMMISSION', direction: 'CREDIT', amountPaise: 4000, entryType: 'COMMISSION_CHARGE' },
    { account: 'GATEWAY_CHARGES', direction: 'CREDIT', amountPaise: 2000, entryType: 'GATEWAY_FEE' },
    { account: 'VENDOR_AVAILABLE', direction: 'CREDIT', amountPaise: 94000, entryType: 'PAYMENT_CAPTURE' },
    { account: 'VENDOR_AVAILABLE', direction: 'DEBIT', amountPaise: 94000, entryType: 'PAYOUT_REQUEST' },
    { account: 'VENDOR_PENDING_PAYOUT', direction: 'CREDIT', amountPaise: 94000, entryType: 'PAYOUT_REQUEST' },
    { account: 'VENDOR_PENDING_PAYOUT', direction: 'DEBIT', amountPaise: 94000, entryType: 'PAYOUT_SETTLED' },
    { account: 'VENDOR_PAID_OUT', direction: 'CREDIT', amountPaise: 94000, entryType: 'PAYOUT_SETTLED' },
    { account: 'REFUND_LIABILITY', direction: 'CREDIT', amountPaise: 50000, entryType: 'REFUND_PRINCIPAL' },
    { account: 'PLATFORM_COMMISSION', direction: 'DEBIT', amountPaise: 2000, entryType: 'COMMISSION_REVERSAL' },
    { account: 'GATEWAY_CHARGES', direction: 'DEBIT', amountPaise: 1000, entryType: 'GATEWAY_FEE_ADJUSTMENT' },
    { account: 'VENDOR_RECOVERABLE', direction: 'DEBIT', amountPaise: 47000, entryType: 'RECOVERABLE_CHARGE' }
  ]);
  assert.equal(ledgerBal.grossSalesPaise, 100000);
  assert.equal(ledgerBal.commissionDeductedPaise, 2000);
  assert.equal(ledgerBal.completedPayoutPaise, 94000);
  assert.equal(ledgerBal.availableBalancePaise, 0);
  assert.equal(ledgerBal.recoverableDebtPaise, 47000);
  assert.equal(ledgerBal.netEarningsPaise, 47000);
});
