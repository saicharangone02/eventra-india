import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import { Server as SocketIOServer } from 'socket.io';

import { env } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { ROLES } from '../src/constants/roles.js';
import { User } from '../src/models/User.js';
import { PlatformConfig } from '../src/models/PlatformConfig.js';
import { Event } from '../src/models/Event.js';
import { Poll } from '../src/models/Poll.js';
import { StaffAssignment } from '../src/models/StaffAssignment.js';
import { VendorTask } from '../src/models/VendorTask.js';
import { Ticket } from '../src/models/Ticket.js';
import { Payment } from '../src/models/Payment.js';
import { DocumentRecord } from '../src/models/DocumentRecord.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { sweepExpiredEventPolls } from '../src/controllers/interactionController.js';
import { encodeOtpForStorage } from '../src/utils/security.js';

let server;
let io;
let baseUrl;
let adminAuth;
let orgAuth;
let vendorAuth;
let attendeeAuth;

async function api(pathUrl, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}/api${pathUrl}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, data: json, raw: text };
}

function buildIsolatedTestUri(uri) {
  const url = new URL(uri);
  url.pathname = '/eventra_integration_test';
  return url.toString();
}

before(async () => {
  await mongoose.connect(buildIsolatedTestUri(env.mongoUri), { serverSelectionTimeoutMS: 8000 });
  await mongoose.connection.dropDatabase();

  const { credentials } = env;
  await PlatformConfig.create({ key: 'default', requireKycForPartners: true });

  const [adminUser, orgUser, vendorUser, attendeeUser] = await User.create([
    {
      name: 'Ananya Deshmukh',
      email: credentials.adminEmail,
      password: credentials.adminPassword,
      role: ROLES.SUPER_ADMIN,
      organization: 'Eventra India Pvt. Ltd.'
    },
    {
      name: 'Rohan Kulkarni',
      email: credentials.organizerEmail,
      password: credentials.organizerPassword,
      role: ROLES.ORGANIZER,
      verificationStatus: 'approved',
      organization: 'Meridian Live India',
      kycDocuments: [
        { docType: 'Company PAN', docNumber: 'AABCM4821K', fileName: 'meridian-pan.pdf', verified: true }
      ]
    },
    {
      name: 'Meera Iyer',
      email: credentials.vendorEmail,
      password: credentials.vendorPassword,
      role: ROLES.VENDOR,
      verificationStatus: 'approved',
      organization: 'RazorCloud India',
      kycDocuments: [
        { docType: 'Business PAN', docNumber: 'AAACR9023L', fileName: 'razorcloud-pan.pdf', verified: true }
      ]
    },
    {
      name: 'Arjun Sharma',
      email: credentials.attendeeEmail,
      password: credentials.attendeePassword,
      role: ROLES.ATTENDEE,
      organization: 'FinStack Bengaluru',
      interests: ['AI', 'Cloud', 'Architecture']
    }
  ]);

  const now = Date.now();
  const liveEv = await Event.create({
    title: 'India AI & Cloud Summit 2026',
    slug: `india-ai-summit-test-${now}`,
    tagline: 'Enterprise AI & Cloud Architecture in Bengaluru',
    description: 'Flagship live AI and Cloud engineering summit hosted at BIEC Bengaluru.',
    category: 'AI & Tech',
    mode: 'in-person',
    status: 'live',
    featured: true,
    moderationStatus: 'approved',
    organizer: orgUser._id,
    startDate: new Date(now - 3600 * 1000),
    endDate: new Date(now + 4 * 3600 * 1000),
    venue: { name: 'BIEC Hall 1', city: 'Bengaluru', country: 'India', address: 'Tumkur Road, Bengaluru' },
    ticketTiers: [
      { name: 'Delegate Pass', price: 2999, capacity: 200, sold: 0 },
      { name: 'Executive VIP', price: 6999, capacity: 50, sold: 0 }
    ],
    seatMap: {
      enabled: true,
      stageLabel: 'MAIN STAGE',
      layoutType: 'theater',
      sections: [
        { name: 'Executive VIP', tierName: 'Executive VIP', color: 'amber', price: 6999, rowLabels: ['A', 'B'], seatsPerRow: 10 },
        { name: 'Delegate Pass', tierName: 'Delegate Pass', color: 'cyan', price: 2999, rowLabels: ['C', 'D'], seatsPerRow: 10 }
      ],
      bookedSeats: []
    },
    promoCodes: [{ code: 'INDIA20', discountPercent: 20, maxUses: 50, usedCount: 0, active: true }]
  });

  await Event.create({
    title: 'Mumbai Symphonic Upcoming Gala',
    slug: `mumbai-symphonic-test-${now}`,
    tagline: 'Orchestral concert in Mumbai',
    description: 'Upcoming orchestral evening at Jio World Convention Centre.',
    category: 'Music & Culture',
    mode: 'in-person',
    status: 'published',
    featured: true,
    moderationStatus: 'approved',
    organizer: orgUser._id,
    startDate: new Date(now + 5 * 24 * 3600 * 1000),
    endDate: new Date(now + 5 * 24 * 3600 * 1000 + 3 * 3600 * 1000),
    venue: { name: 'Jio World Convention Centre', city: 'Mumbai', country: 'India' },
    ticketTiers: [{ name: 'Silver Circle', price: 2499, capacity: 150, sold: 0 }],
    seatMap: {
      enabled: true,
      stageLabel: 'MAIN CONCERT STAGE',
      layoutType: 'theater',
      sections: [
        { name: 'Silver Circle', tierName: 'Silver Circle', color: 'cyan', price: 2499, rowLabels: ['A', 'B'], seatsPerRow: 10 }
      ],
      bookedSeats: []
    }
  });

  await Poll.create({
    event: liveEv._id,
    createdBy: orgUser._id,
    question: 'Which architecture track next?',
    isActive: true,
    active: true,
    options: [{ text: 'Agentic Systems' }, { text: 'GPU Inference' }]
  });

  const app = createApp();
  server = http.createServer(app);
  io = new SocketIOServer(server, { cors: { origin: '*' } });
  app.set('io', io);
  await sweepExpiredEventPolls(io);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const login = async (email, password, portal = 'user') => {
    assert.ok(email && password, 'Test credentials must be configured in server/.env');
    const res = await api(`/auth/login/${portal}`, { method: 'POST', body: { email, password } });
    assert.equal(res.status, 200, `Login failed for ${email}: ${res.raw}`);
    return res.data;
  };
  [adminAuth, orgAuth, vendorAuth, attendeeAuth] = await Promise.all([
    login(adminUser.email, credentials.adminPassword, 'admin'),
    login(orgUser.email, credentials.organizerPassword, 'organizer'),
    login(vendorUser.email, credentials.vendorPassword, 'vendor'),
    login(attendeeUser.email, credentials.attendeePassword, 'user')
  ]);
});

after(async () => {
  io?.close();
  server?.close();
  await mongoose.connection.dropDatabase().catch(() => {});
  await mongoose.disconnect();
});

test('Vendor cannot self-book booths (404) or purchase attendee tickets (403)', async () => {
  const boothRes = await api('/vendors/book-booth', {
    method: 'POST',
    token: vendorAuth.accessToken,
    body: { eventId: new mongoose.Types.ObjectId().toString() }
  });
  assert.equal(boothRes.status, 404);

  const evRes = await api('/events');
  const liveEv = (evRes.data.events || []).find((e) => e.status === 'live');
  assert.ok(liveEv, 'Seeded live event should exist');

  const buyRes = await api('/payments/create-order', {
    method: 'POST',
    token: vendorAuth.accessToken,
    body: {
      eventId: liveEv._id,
      tierId: liveEv.ticketTiers?.[0]?._id,
      quantity: 1,
      paymentMethod: 'razorpay'
    }
  });
  assert.equal(buyRes.status, 403);
});

test('Live stage polls isolate by eventId, require login, stay hidden off-air, and auto-close on cancellation/end', async () => {
  const evRes = await api('/events');
  const events = evRes.data.events || [];
  const liveEv = events.find((e) => e.status === 'live');
  const futureEv = events.find((e) => e.status === 'published' && new Date(e.startDate) > new Date());
  assert.ok(liveEv && futureEv);

  // Unauthenticated users cannot access polls
  const guestPolls = await api(`/interactions/polls/event/${liveEv._id}`);
  assert.equal(guestPolls.status, 401);

  const livePolls = await api(`/interactions/polls/event/${liveEv._id}`, { token: attendeeAuth.accessToken });
  assert.equal(livePolls.status, 200);
  assert.equal(livePolls.data.isLiveShow, true);
  assert.ok(livePolls.data.polls.every((p) => String(p.event) === String(liveEv._id)));

  const futurePolls = await api(`/interactions/polls/event/${futureEv._id}`, { token: attendeeAuth.accessToken });
  assert.equal(futurePolls.status, 200);
  assert.equal(futurePolls.data.isLiveShow, false);
  assert.equal(futurePolls.data.polls.length, 0);

  const createOffAir = await api(`/interactions/polls/event/${futureEv._id}`, {
    method: 'POST',
    token: orgAuth.accessToken,
    body: { question: 'Off-air test?', options: ['A', 'B'] }
  });
  assert.equal(createOffAir.status, 400);

  const suggestOffAir = await api(`/ai/suggest-poll/${futureEv._id}`, {
    method: 'POST',
    token: orgAuth.accessToken
  });
  assert.equal(suggestOffAir.status, 400);

  const registerStartedEv = await api('/payments/create-order', {
    method: 'POST',
    token: attendeeAuth.accessToken,
    body: {
      eventId: liveEv._id,
      tierId: liveEv.ticketTiers?.[0]?._id,
      quantity: 1,
      paymentMethod: 'razorpay'
    }
  });
  assert.equal(registerStartedEv.status, 400);

  const cancelledEv = await Event.create({
    title: 'Test Cancelled Event',
    description: 'Temp event for poll sweep verification',
    organizer: orgAuth.user._id,
    status: 'cancelled',
    startDate: new Date(Date.now() - 3600 * 1000),
    endDate: new Date(Date.now() + 3600 * 1000),
    category: 'Music & Culture',
    mode: 'in-person'
  });
  const stalePoll = await Poll.create({
    event: cancelledEv._id,
    createdBy: orgAuth.user._id,
    question: 'Should close automatically?',
    isActive: true,
    active: true,
    options: [{ text: 'Yes' }, { text: 'No' }]
  });
  try {
    const checkCancelled = await api(`/interactions/polls/event/${cancelledEv._id}`, { token: attendeeAuth.accessToken });
    assert.equal(checkCancelled.data.isLiveShow, false);
    assert.equal(checkCancelled.data.polls.length, 0);
    const updatedPoll = await Poll.findById(stalePoll._id);
    assert.equal(updatedPoll.isActive, false);
  } finally {
    await Poll.deleteMany({ event: cancelledEv._id });
    await Event.findByIdAndDelete(cancelledEv._id);
  }

  // Ended show MUST NOT appear on Home, Explore, Search, AI Search, or direct detail endpoint
  const endedSearchShow = await Event.create({
    title: 'Unique Past Tech Confluence 2025',
    description: 'Ended featured conference must be completely hidden from all pages',
    organizer: orgAuth.user._id,
    status: 'published',
    featured: true,
    moderationStatus: 'approved',
    startDate: new Date(Date.now() - 48 * 3600 * 1000),
    endDate: new Date(Date.now() - 24 * 3600 * 1000),
    category: 'AI & Tech',
    mode: 'in-person'
  });
  try {
    const [homeRes, exploreRes, searchRes, aiSearchRes, detailRes] = await Promise.all([
      api('/events?featured=true'),
      api('/events?status=all&includeEnded=true'),
      api('/events?search=Confluence%202025'),
      api('/ai/search', { method: 'POST', body: { query: 'Confluence 2025' } }),
      api(`/events/${endedSearchShow._id}`)
    ]);
    assert.equal(homeRes.status, 200);
    assert.ok(!(homeRes.data.events || []).some((e) => String(e._id) === String(endedSearchShow._id)), 'Ended event must not appear on Home featured');
    assert.equal(exploreRes.status, 200);
    assert.ok(!(exploreRes.data.events || []).some((e) => String(e._id) === String(endedSearchShow._id)), 'Ended event must not appear on Explore');
    assert.equal(searchRes.status, 200);
    assert.ok(!(searchRes.data.events || []).some((e) => String(e._id) === String(endedSearchShow._id)), 'Ended event must not appear in Search');
    assert.equal(aiSearchRes.status, 200);
    assert.ok(!(aiSearchRes.data.results || []).some((r) => String(r.event?._id) === String(endedSearchShow._id)), 'Ended event must not appear in AI Search');
    assert.equal(detailRes.status, 404, 'Ended event detail must return 404');
  } finally {
    await Event.findByIdAndDelete(endedSearchShow._id);
  }
});

test('Gemini AI Copilot and Event Concierge return live AI answers', async () => {
  const statusRes = await api('/ai/status');
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.data.mode, 'live');

  const copilotRes = await api('/ai/copilot', {
    method: 'POST',
    token: attendeeAuth.accessToken,
    body: {
      message: 'Which AI event is in Bengaluru right now?',
      history: [{ role: 'assistant', text: 'Hello! How can I assist you?' }]
    }
  });
  assert.equal(copilotRes.status, 200);
  assert.match(copilotRes.data.engine, /Gemini/i);
  assert.ok(copilotRes.data.reply.length > 20);

  const evRes = await api('/events');
  const liveEv = (evRes.data.events || []).find((e) => e.status === 'live');
  const conciergeRes = await api(`/ai/concierge/${liveEv._id}`, {
    method: 'POST',
    body: { question: 'Where is the venue located?' }
  });
  assert.equal(conciergeRes.status, 200);
  assert.match(conciergeRes.data.engine, /Gemini/i);
  assert.ok(conciergeRes.data.answer.length > 15);
});

test('KYC download enforces owner or Super Admin RBAC and reports AWS S3 config status', async () => {
  const storageRes = await api('/auth/storage-status', { token: adminAuth.accessToken });
  assert.equal(storageRes.status, 200);
  assert.equal(storageRes.data.storage.configured, true);
  assert.equal(storageRes.data.storage.bucket, 'eventra-docs');

  const orgId = orgAuth.user._id;
  const ownerDl = await api(`/auth/kyc-documents/${orgId}/0/download`, { token: orgAuth.accessToken });
  assert.equal(ownerDl.status, 200);
  assert.ok(ownerDl.raw.includes('Meridian'));

  const adminDl = await api(`/auth/kyc-documents/${orgId}/0/download`, { token: adminAuth.accessToken });
  assert.equal(adminDl.status, 200);

  const attendeeDl = await api(`/auth/kyc-documents/${orgId}/0/download`, { token: attendeeAuth.accessToken });
  assert.equal(attendeeDl.status, 403);

  const vendorDl = await api(`/auth/kyc-documents/${orgId}/0/download`, { token: vendorAuth.accessToken });
  assert.equal(vendorDl.status, 403);
});

test('Razorpay settlement works end-to-end and legacy fake payout bypasses are disabled', async () => {
  const bypassRes = await api('/admin/treasury/release', {
    method: 'POST',
    token: adminAuth.accessToken,
    body: { organizerId: orgAuth.user._id }
  });
  assert.equal(bypassRes.status, 400);

  const evRes = await api('/events');
  const liveEv = (evRes.data.events || []).find((e) => e.status === 'live');

  const task = await VendorTask.create({
    event: liveEv._id,
    vendor: vendorAuth.user._id,
    organizer: orgAuth.user._id,
    companyName: 'RazorCloud India',
    contractType: 'service_payout',
    boothCode: 'WO-TEST-01',
    deliverableTitle: 'Test Audio Calibration',
    sponsorshipValue: 15000,
    gstAmount: 2700,
    netPayableAmount: 17700,
    paymentStatus: 'invoice_sent'
  });

  let createdPaymentId;
  try {
    const orderRes = await api('/payments/create-order', {
      method: 'POST',
      token: orgAuth.accessToken,
      body: { vendorPayoutTaskId: task._id.toString(), paymentMethod: 'razorpay' }
    });
    assert.equal(orderRes.status, 201);
    assert.equal(orderRes.data.mode, 'razorpay_live');
    createdPaymentId = orderRes.data.paymentId;

    const rzpPayId = 'pay_e2e_testwork99';
    const verifyRes = await api('/payments/verify', {
      method: 'POST',
      token: orgAuth.accessToken,
      body: {
        paymentId: createdPaymentId,
        razorpay_order_id: orderRes.data.orderId,
        razorpay_payment_id: rzpPayId,
        razorpay_signature: crypto
          .createHmac('sha256', env.razorpayKeySecret)
          .update(`${orderRes.data.orderId}|${rzpPayId}`)
          .digest('hex'),
        paymentMethod: 'razorpay'
      }
    });
    assert.equal(verifyRes.status, 200);
    const updatedTask = await VendorTask.findById(task._id);
    assert.equal(updatedTask.paymentStatus, 'settled');
  } finally {
    if (createdPaymentId) await Payment.findByIdAndDelete(createdPaymentId);
    await VendorTask.findByIdAndDelete(task._id);
  }
});

test('Seat limit enforces max 4 seats per user per event', async () => {
  const evRes = await api('/events');
  const seatEv = (evRes.data.events || []).find((e) => e.seatMap?.enabled && new Date(e.startDate) > new Date());
  assert.ok(seatEv);

  const booked = new Set(seatEv.seatMap.bookedSeats || []);
  const freeSeats = [];
  for (const sec of seatEv.seatMap.sections || []) {
    for (const r of sec.rowLabels || []) {
      for (let c = 1; c <= (sec.seatsPerRow || 10); c += 1) {
        const s = `${r}${c}`;
        if (!booked.has(s)) freeSeats.push(s);
        if (freeSeats.length >= 5) break;
      }
      if (freeSeats.length >= 5) break;
    }
    if (freeSeats.length >= 5) break;
  }
  assert.ok(freeSeats.length >= 5, 'Need at least 5 free seats for limit test');

  const overLimit = await api('/payments/create-order', {
    method: 'POST',
    token: attendeeAuth.accessToken,
    body: {
      eventId: seatEv._id,
      selectedSeats: freeSeats.slice(0, 5),
      paymentMethod: 'razorpay'
    }
  });
  assert.equal(overLimit.status, 400);
});

test('Concurrent seat booking race condition permits exactly one winner (201) and rejects conflict (409)', async () => {
  const evRes = await api('/events');
  const seatEv = (evRes.data.events || []).find((e) => e.seatMap?.enabled && new Date(e.startDate) > new Date());
  assert.ok(seatEv);

  const booked = new Set(seatEv.seatMap.bookedSeats || []);
  let targetSeat = null;
  for (const sec of seatEv.seatMap.sections || []) {
    for (const r of sec.rowLabels || []) {
      for (let c = 1; c <= (sec.seatsPerRow || 10); c += 1) {
        const s = `${r}${c}`;
        if (!booked.has(s)) {
          targetSeat = s;
          break;
        }
      }
      if (targetSeat) break;
    }
    if (targetSeat) break;
  }
  assert.ok(targetSeat, 'Need 1 open seat for race test');

  const [r1, r2] = await Promise.all([
    api('/payments/create-order', {
      method: 'POST',
      token: attendeeAuth.accessToken,
      body: { eventId: seatEv._id, selectedSeats: [targetSeat], paymentMethod: 'razorpay' }
    }),
    api('/payments/create-order', {
      method: 'POST',
      token: orgAuth.accessToken,
      body: { eventId: seatEv._id, selectedSeats: [targetSeat], paymentMethod: 'razorpay' }
    })
  ]);

  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 409], `Expected one 201 and one 409 on concurrent seat lock, got ${statuses}`);

  const winner = r1.status === 201 ? r1 : r2;
  await api(`/payments/${winner.data.paymentId}/fail`, {
    method: 'POST',
    token: r1.status === 201 ? attendeeAuth.accessToken : orgAuth.accessToken,
    body: { reason: 'Race test cleanup' }
  });
  await Payment.findByIdAndDelete(winner.data.paymentId);
});

test('Upload API rejects >1MB files and disallowed MIME types while accepting valid <=1MB PNG', async () => {
  const badMime = await api('/auth/upload-media', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      folder: 'event-covers',
      fileName: 'script.txt',
      mimeType: 'text/plain',
      fileContentBase64: Buffer.from('NOT_AN_IMAGE').toString('base64')
    }
  });
  assert.equal(badMime.status, 400);

  const oversized = await api('/auth/upload-media', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      folder: 'event-covers',
      fileName: 'huge.png',
      mimeType: 'image/png',
      fileContentBase64: Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.alloc(1024 * 1024 + 128, 0x41)
      ]).toString('base64')
    }
  });
  assert.equal(oversized.status, 400);

  // Valid 1x1 PNG (< 1 MB)
  const tinyPngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aW1oAAAAASUVORK5CYII=';
  const okPng = await api('/auth/upload-media', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      folder: 'event-covers',
      fileName: 'cover.png',
      mimeType: 'image/png',
      fileContentBase64: `data:image/png;base64,${tinyPngB64}`
    }
  });
  assert.equal(okPng.status, 201);
  assert.ok(okPng.data.asset.url.startsWith('/api/auth/media/'));
  assert.ok(okPng.data.document?._id, 'DocumentRecord should be persisted in MongoDB');
  assert.ok(okPng.data.document?.s3Url, 'MongoDB DocumentRecord should store s3Url link');
  assert.ok(okPng.data.document?.downloadUrl?.startsWith('/api/auth/documents/'), 'MongoDB DocumentRecord should store downloadUrl');

  const docsListRes = await api('/auth/documents', { token: orgAuth.accessToken });
  assert.equal(docsListRes.status, 200);
  assert.ok((docsListRes.data.documents || []).some((d) => String(d._id) === String(okPng.data.document._id)));

  const dlRes = await fetch(`${baseUrl}${okPng.data.document.downloadUrl}`, {
    headers: { Authorization: `Bearer ${orgAuth.accessToken}` }
  });
  assert.equal(dlRes.status, 200);
  assert.ok((dlRes.headers.get('content-disposition') || '').includes('attachment'));

  const fetchBack = await fetch(`${baseUrl}${okPng.data.asset.url}`);
  assert.equal(fetchBack.status, 200);
  await DocumentRecord.findByIdAndDelete(okPng.data.document._id);
  if (okPng.data.asset.storageProvider === 'local_encrypted_vault' && okPng.data.asset.s3Key) {
    const f = path.resolve(process.cwd(), 'storage', 's3-assets', okPng.data.asset.s3Key);
    await fs.unlink(f).catch(() => {});
    await fs.unlink(`${f}.meta.json`).catch(() => {});
  }
});

test('Multi-vendor competitive RFP proposal window restricts both vendor bidding and organiser acceptance strictly inside configured window', async () => {
  const evRes = await api('/events');
  const liveEv = (evRes.data.events || []).find((e) => e.status === 'live');
  const now = Date.now();

  // Create RFP with future dedicated proposal window (opens in 2h, closes in 6h)
  const createRes = await api('/vendors/rfps', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      eventId: liveEv._id,
      deliverableTitle: 'Competitive Test Lighting Rig',
      shopCategory: 'Stage & AV Production',
      budgetEstimate: 75000,
      proposalOpensAt: new Date(now + 2 * 3600_000).toISOString(),
      proposalDeadline: new Date(now + 6 * 3600_000).toISOString()
    }
  });
  assert.equal(createRes.status, 201);
  const rfpId = createRes.data.rfp._id;

  // Posting exact duplicate tender (same event, category, and title) is blocked (409),
  // while posting a different category tender on the same event remains allowed.
  const duplicateRfpRes = await api('/vendors/rfps', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      eventId: liveEv._id,
      deliverableTitle: 'Competitive Test Lighting Rig',
      shopCategory: 'Stage & AV Production',
      budgetEstimate: 75000,
      proposalOpensAt: new Date(now + 2 * 3600_000).toISOString(),
      proposalDeadline: new Date(now + 6 * 3600_000).toISOString()
    }
  });
  assert.equal(duplicateRfpRes.status, 409);

  try {
    // Bidding BEFORE proposal window opens MUST be rejected (400)
    const earlyBid = await api(`/vendors/rfps/${rfpId}/bid`, {
      method: 'POST',
      token: vendorAuth.accessToken,
      body: { bidAmount: 68000, proposedDays: 5 }
    });
    assert.equal(earlyBid.status, 400);

    // Organiser opens the dedicated proposal window right now
    const openWin = await api(`/vendors/rfps/${rfpId}/proposal-window`, {
      method: 'PATCH',
      token: orgAuth.accessToken,
      body: {
        proposalOpensAt: new Date(now - 60_000).toISOString(),
        proposalDeadline: new Date(now + 2 * 3600_000).toISOString()
      }
    });
    assert.equal(openWin.status, 200);

    // Vendor CAN submit 1 proposal inside dedicated window, and cannot upload a second/multiple proposal (409)
    const bidRes = await api(`/vendors/rfps/${rfpId}/bid`, {
      method: 'POST',
      token: vendorAuth.accessToken,
      body: { bidAmount: 68000, proposedDays: 5, proposalNotes: 'DMX line array & backup generator' }
    });
    assert.equal(bidRes.status, 200);
    assert.equal(bidRes.data.rfp.proposals.length, 1);

    const duplicateBidRes = await api(`/vendors/rfps/${rfpId}/bid`, {
      method: 'POST',
      token: vendorAuth.accessToken,
      body: { bidAmount: 65000, proposedDays: 4, proposalNotes: 'Duplicate second proposal attempt' }
    });
    assert.equal(duplicateBidRes.status, 409);

    const proposalId = bidRes.data.rfp.proposals[0]._id;

    // Simulate expired deadline in DB: organiser accepting AFTER deadline closes MUST fail (400)
    await VendorTask.updateOne({ _id: rfpId }, { $set: { proposalDeadline: new Date(Date.now() - 60_000) } });
    const expiredBid = await api(`/vendors/rfps/${rfpId}/bid`, {
      method: 'POST',
      token: vendorAuth.accessToken,
      body: { bidAmount: 66000, proposedDays: 5 }
    });
    assert.equal(expiredBid.status, 400);

    const expiredAward = await api(`/vendors/rfps/${rfpId}/award`, {
      method: 'POST',
      token: orgAuth.accessToken,
      body: { proposalId }
    });
    assert.equal(expiredAward.status, 400);

    // Organiser extends window back open and accepts proposal inside dedicated time
    const reopenWin = await api(`/vendors/rfps/${rfpId}/proposal-window`, {
      method: 'PATCH',
      token: orgAuth.accessToken,
      body: { proposalDeadline: new Date(Date.now() + 2 * 3600_000).toISOString() }
    });
    assert.equal(reopenWin.status, 200);

    const awardRes = await api(`/vendors/rfps/${rfpId}/award`, {
      method: 'POST',
      token: orgAuth.accessToken,
      body: { proposalId }
    });
    assert.equal(awardRes.status, 200);
    assert.equal(awardRes.data.rfp.escrowAmount, 68000);
  } finally {
    await VendorTask.findByIdAndDelete(rfpId);
  }
});

test('Forgot password OTP flow resets password cleanly and restores original credentials', async () => {
  const { attendeeEmail, attendeePassword } = env.credentials;
  const forgotRes = await api('/auth/forgot-password', {
    method: 'POST',
    body: { email: attendeeEmail }
  });
  assert.equal(forgotRes.status, 200);
  let otp = forgotRes.data.devPreviewOtp;
  if (!otp) {
    assert.equal(forgotRes.data.emailMode, 'smtp_live');
    otp = '654321';
    await User.updateOne(
      { email: attendeeEmail },
      {
        resetPasswordOtpHash: encodeOtpForStorage(otp, env.nodeEnv),
        resetPasswordOtpExpires: new Date(Date.now() + 15 * 60 * 1000)
      }
    );
  }

  const verifyOtpRes = await api('/auth/verify-reset-otp', {
    method: 'POST',
    body: { email: attendeeEmail, otp }
  });
  assert.equal(verifyOtpRes.status, 200);
  assert.equal(verifyOtpRes.data.verified, true);

  // Reusing the existing password must be rejected
  const reuseRes = await api('/auth/reset-password', {
    method: 'POST',
    body: { email: attendeeEmail, otp, newPassword: attendeePassword }
  });
  assert.equal(reuseRes.status, 400);

  const tempPass = '482910';
  const resetRes = await api('/auth/reset-password', {
    method: 'POST',
    body: { email: attendeeEmail, otp, newPassword: tempPass }
  });
  assert.equal(resetRes.status, 200);

  // Old password MUST fail to authenticate immediately after update
  const oldLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: attendeeEmail, password: attendeePassword }
  });
  assert.equal(oldLogin.status, 401);

  const loginNew = await api('/auth/login', {
    method: 'POST',
    body: { email: attendeeEmail, password: tempPass }
  });
  assert.equal(loginNew.status, 200);

  // Restore original password so other test runs remain deterministic
  const uDoc = await User.findOne({ email: attendeeEmail }).select('+password');
  uDoc.password = attendeePassword;
  await uDoc.save();
});

test('Promo validation, waitlist notification, and signed Razorpay webhook capture work end-to-end', async () => {
  const evRes = await api('/events');
  const cutoffThreshold = Date.now() + 6 * 3600 * 1000;
  const openEv = (evRes.data.events || []).find(
    (e) => e.status === 'published' && new Date(e.startDate).getTime() > cutoffThreshold
  );
  assert.ok(openEv);

  // Events starting within 6 hours must reject online bookings, waitlist joins, and bulk passes
  const cutoffEv = await Event.create({
    title: 'Within Cutoff Summit',
    description: 'Temp event starting inside 6-hour booking cutoff window',
    organizer: orgAuth.user._id,
    status: 'published',
    moderationStatus: 'approved',
    startDate: new Date(Date.now() + 3 * 3600 * 1000),
    endDate: new Date(Date.now() + 7 * 3600 * 1000),
    venue: { name: 'KTPO Hall', city: 'Bengaluru', country: 'India' },
    ticketTiers: [{ name: 'Delegate', price: 1499, capacity: 40, sold: 0 }]
  });
  try {
    const cutoffBook = await api('/tickets/book', {
      method: 'POST',
      token: attendeeAuth.accessToken,
      body: { eventId: cutoffEv._id, tierId: cutoffEv.ticketTiers[0]._id, quantity: 1 }
    });
    assert.equal(cutoffBook.status, 400);
    assert.match(cutoffBook.data.message || '', /6 hours/i);

    const cutoffOrder = await api('/payments/create-order', {
      method: 'POST',
      token: attendeeAuth.accessToken,
      body: { eventId: cutoffEv._id, tierId: cutoffEv.ticketTiers[0]._id, quantity: 1, paymentMethod: 'razorpay' }
    });
    assert.equal(cutoffOrder.status, 400);
    assert.match(cutoffOrder.data.message || '', /6 hours/i);

    const cutoffBulk = await api('/tickets/bulk-book', {
      method: 'POST',
      token: orgAuth.accessToken,
      body: { eventId: cutoffEv._id, tierId: cutoffEv.ticketTiers[0]._id, quantity: 2 }
    });
    assert.equal(cutoffBulk.status, 400);
  } finally {
    await Event.findByIdAndDelete(cutoffEv._id);
  }

  // 1. Add and validate promo code on open upcoming event (> 6h before startDate)
  const testCode = 'FREEFIT15';
  const addPromo = await api(`/events/${openEv._id}/promos`, {
    method: 'POST',
    token: orgAuth.accessToken,
    body: { code: testCode, discountPercent: 15, maxUses: 5, active: true }
  });
  assert.equal(addPromo.status, 201);

  const checkPromo = await api(`/events/${openEv._id}/promo-validate`, {
    method: 'POST',
    token: attendeeAuth.accessToken,
    body: { code: testCode }
  });
  assert.equal(checkPromo.status, 200);
  assert.equal(checkPromo.data.promo.discountPercent, 15);

  // 2. Join waitlist & confirm
  const waitRes = await api(`/events/${openEv._id}/waitlist`, {
    method: 'POST',
    token: attendeeAuth.accessToken,
    body: { tierName: openEv.ticketTiers[0].name, seatsRequested: 1 }
  });
  assert.ok([200, 201].includes(waitRes.status));

  // 3. Reject unsigned/invalid webhook (401)
  const badWebhook = await api('/payments/webhook', {
    method: 'POST',
    body: { event: 'payment.captured' }
  });
  assert.equal(badWebhook.status, 401);

  // 4. Create order and capture via valid HMAC-SHA256 Razorpay webhook
  const tier = openEv.ticketTiers[0];
  const orderRes = await api('/payments/create-order', {
    method: 'POST',
    token: adminAuth.accessToken,
    body: { eventId: openEv._id, tierId: tier._id, quantity: 1, promoCode: testCode }
  });
  assert.equal(orderRes.status, 201);

  const webhookBody = JSON.stringify({
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: 'pay_webhook_test_001',
          order_id: orderRes.data.orderId,
          method: 'upi'
        }
      }
    }
  });
  const sig = crypto
    .createHmac('sha256', env.razorpayWebhookSecret || env.razorpayKeySecret)
    .update(webhookBody)
    .digest('hex');

  const okWebhookRes = await fetch(`${baseUrl}/api/payments/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': sig },
    body: webhookBody
  });
  assert.equal(okWebhookRes.status, 200);
  const webhookJson = await okWebhookRes.json();
  assert.equal(webhookJson.handled, 'payment.captured');

  const updatedPay = await Payment.findById(orderRes.data.paymentId);
  assert.equal(updatedPay.paymentStatus, 'succeeded');
  assert.ok(updatedPay.ticket, 'Webhook should issue ticket automatically');

  // Cleanup test artifacts
  if (updatedPay?.ticket) {
    await api(`/tickets/${updatedPay.ticket}/cancel`, {
      method: 'POST',
      token: adminAuth.accessToken,
      body: { reason: 'Automated webhook test cleanup' }
    });
    await Ticket.findByIdAndDelete(updatedPay.ticket);
  }
  await Payment.findByIdAndDelete(orderRes.data.paymentId);
  await Event.updateOne(
    { _id: openEv._id },
    {
      $pull: {
        promoCodes: { code: testCode },
        waitlist: { email: env.credentials.attendeeEmail }
      }
    }
  );
});

test('Partner forgot password and KYC document update lock access until Super Admin re-verifies', async () => {
  const { vendorEmail, vendorPassword } = env.credentials;

  // 1. Partner password reset OTP verification
  const fRes = await api('/auth/forgot-password', { method: 'POST', body: { email: vendorEmail } });
  assert.equal(fRes.status, 200);
  let partnerOtp = fRes.data.devPreviewOtp;
  if (!partnerOtp) {
    assert.equal(fRes.data.emailMode, 'smtp_live');
    partnerOtp = '778899';
    await User.updateOne(
      { email: vendorEmail },
      {
        resetPasswordOtpHash: encodeOtpForStorage(partnerOtp, env.nodeEnv),
        resetPasswordOtpExpires: new Date(Date.now() + 15 * 60 * 1000)
      }
    );
  }
  const rRes = await api('/auth/reset-password', {
    method: 'POST',
    body: { email: vendorEmail, otp: partnerOtp, newPassword: '739204' }
  });
  assert.equal(rRes.status, 200);

  const reLogin = await api('/auth/login/vendor', {
    method: 'POST',
    body: { email: vendorEmail, password: '739204' }
  });
  assert.equal(reLogin.status, 200);

  // Restore original vendor password
  const vDoc = await User.findOne({ email: vendorEmail }).select('+password');
  vDoc.password = vendorPassword;
  await vDoc.save();

  // 2. Unprompted KYC upload by approved partner is rejected until Super Admin requests update (403)
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  ).toString('base64');

  const unrequestedUpload = await api('/auth/resubmit-kyc', {
    method: 'POST',
    token: reLogin.data.accessToken,
    body: {
      kycDocuments: [
        {
          docType: 'Trade / FSSAI / Shop Act License',
          docNumber: 'FSSAI-UNREQ-2026',
          fileName: 'unrequested.png',
          mimeType: 'image/png',
          fileContentBase64: tinyPng
        }
      ]
    }
  });
  assert.equal(unrequestedUpload.status, 403);

  // 3. Super Admin requests a single document re-upload (portal remains active)
  const reqKycRes = await api(`/admin/users/${reLogin.data.user._id}/request-kyc-update`, {
    method: 'POST',
    token: adminAuth.accessToken,
    body: {
      requestedDocs: ['Trade / FSSAI / Shop Act License'],
      reason: 'Renewed license certificate requested'
    }
  });
  assert.equal(reqKycRes.status, 200);
  assert.equal(reqKycRes.data.user.kycUpdateRequest?.requested, true);
  assert.equal(reqKycRes.data.user.verificationStatus, 'approved');

  // 4. Partner uploads requested doc -> portal stays unblocked (approved, NOT pending_review)
  const updateKycRes = await api('/auth/resubmit-kyc', {
    method: 'POST',
    token: reLogin.data.accessToken,
    body: {
      kycDocuments: [
        {
          docType: 'Trade / FSSAI / Shop Act License',
          docNumber: 'FSSAI-UPD-2026',
          fileName: 'updated-trade-license.png',
          mimeType: 'image/png',
          fileContentBase64: tinyPng
        }
      ]
    }
  });
  assert.equal(updateKycRes.status, 200);
  assert.equal(updateKycRes.data.portalBlocked, false);
  assert.equal(updateKycRes.data.user.verificationStatus, 'approved');

  // 5. Partner commercial RFP operations remain completely active (200) while awaiting Admin doc sign-off
  const activeOpsRes = await api('/vendors/rfps', {
    token: reLogin.data.accessToken
  });
  assert.equal(activeOpsRes.status, 200);

  // 6. Super Admin marks updated doc approved cleanly
  const approveRes = await api(`/admin/users/${reLogin.data.user._id}/kyc`, {
    method: 'PATCH',
    token: adminAuth.accessToken,
    body: { decision: 'approved', reason: 'Updated license verified' }
  });
  assert.equal(approveRes.status, 200);
  assert.equal(approveRes.data.user.verificationStatus, 'approved');
});

test('Event creation enforces valid date/time and auto-removes expired shows from current & show pages', async () => {
  // Missing or inverted close date/time must be rejected (400)
  const badPast = await api('/events', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      title: 'Invalid Past Event',
      description: 'Should be rejected because close time is in the past',
      startDate: new Date(Date.now() - 7200 * 1000).toISOString(),
      endDate: new Date(Date.now() - 3600 * 1000).toISOString()
    }
  });
  assert.equal(badPast.status, 400);

  const badInverted = await api('/events', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      title: 'Inverted Dates Event',
      description: 'Close date is before start date',
      startDate: new Date(Date.now() + 7200 * 1000).toISOString(),
      endDate: new Date(Date.now() + 3600 * 1000).toISOString()
    }
  });
  assert.equal(badInverted.status, 400);

  // Create a valid active show expiring in 2 hours, verify it shows in current & shows listings, then advance close time past now
  const validRes = await api('/events', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      title: 'Auto Expiry Verification Show',
      description: 'Tests close time removal from current events and show listings',
      category: 'Music & Culture',
      mode: 'in-person',
      startDate: new Date(Date.now() + 60 * 1000).toISOString(),
      endDate: new Date(Date.now() + 7200 * 1000).toISOString(),
      venue: { name: 'NCPA Stage', city: 'Mumbai', country: 'India' }
    }
  });
  assert.equal(validRes.status, 201);
  const createdId = validRes.data.event._id;

  try {
    const beforeExpire = await api('/events');
    assert.ok((beforeExpire.data.events || []).some((e) => String(e._id) === String(createdId)));

    // Simulate closing time passing
    await Event.updateOne(
      { _id: createdId },
      { $set: { startDate: new Date(Date.now() - 7200 * 1000), endDate: new Date(Date.now() - 1000) } }
    );

    const afterExpire = await api('/events');
    assert.ok(!(afterExpire.data.events || []).some((e) => String(e._id) === String(createdId)), 'Expired event must be removed from current/show listings');

    const dbEv = await Event.findById(createdId);
    assert.equal(dbEv.status, 'completed', 'Expired event status should auto-transition to completed');
  } finally {
    await Event.findByIdAndDelete(createdId);
  }
});

test('Ground staff accounts are restricted to Organizer/Super Admin, dispatch onboarding email, and support manual counter pass issuance', async () => {
  const openEvent = await Event.findOne({ title: 'Mumbai Symphonic Upcoming Gala' });
  const liveEvent = await Event.findOne({ title: 'India AI & Cloud Summit 2026' });
  assert.ok(openEvent && liveEvent, 'Test events must exist');

  // 1. Vendor and Attendee accounts must be blocked from assigning/creating ground staff (403)
  const vendorAttempt = await api('/staff/assign', {
    method: 'POST',
    token: vendorAuth.accessToken,
    body: {
      eventId: openEvent._id,
      name: 'Unauthorized Vendor Staff',
      email: 'unauth.vendor.staff@eventra.in',
      staffRole: 'Box Office / Manual Counter',
      assignedGate: 'Box Office Counter 9'
    }
  });
  assert.equal(vendorAttempt.status, 403);

  const attendeeAttempt = await api('/staff/assign', {
    method: 'POST',
    token: attendeeAuth.accessToken,
    body: {
      eventId: openEvent._id,
      name: 'Unauthorized Attendee Staff',
      email: 'unauth.attendee.staff@eventra.in',
      staffRole: 'Gate Scanner',
      assignedGate: 'Main Entry'
    }
  });
  assert.equal(attendeeAttempt.status, 403);

  // 2. Organizer invites a Ground Staff member without plaintext passwords & grants Box Office permissions
  const staffEmail = `counter.staff.${Date.now()}@eventra.in`;
  const orgAssign = await api('/staff/assign', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      eventId: openEvent._id,
      name: 'Vikramaditya Nair',
      email: staffEmail,
      phone: '+91 98200 11223',
      staffRole: 'Box Office / Manual Counter',
      assignedGate: 'Box Office Counter 1',
      shiftStart: '08:30 AM',
      shiftEnd: '06:30 PM',
      permissions: ['on_location_booking', 'cash_collection', 'cash_confirmation', 'qr_verification', 'attendance_management', 'view_bookings'],
      counterNotes: 'Verify photo ID for walk-in delegates before admitting.'
    }
  });
  assert.equal(orgAssign.status, 201);
  assert.equal(orgAssign.data.emailSent, true);
  assert.equal('inviteToken' in orgAssign.data, false, 'Must not expose raw invitation token in API JSON');
  assert.equal('password' in orgAssign.data, false);
  assert.equal(orgAssign.data.assignment.staffRole, 'Box Office / Manual Counter');
  assert.equal(orgAssign.data.assignment.counterNotes, 'Verify photo ID for walk-in delegates before admitting.');

  // Unactivated staff cannot log in before setting password via activation token
  const unactivatedLogin = await api('/auth/login/staff', {
    method: 'POST',
    body: { email: staffEmail, password: 'AnyPassword123' }
  });
  assert.equal(unactivatedLogin.status, 403);

  // Set deterministic single-use token to exercise /auth/staff/invite/:token + /auth/staff/activate
  const rawInviteTok = crypto.randomBytes(24).toString('hex');
  await StaffAssignment.updateOne(
    { _id: orgAssign.data.assignment._id },
    {
      $set: {
        inviteTokenHash: crypto.createHash('sha256').update(rawInviteTok).digest('hex'),
        inviteTokenExpiresAt: new Date(Date.now() + 3600_000)
      }
    }
  );

  const inviteInfoRes = await api(`/auth/staff/invite/${rawInviteTok}`);
  assert.equal(inviteInfoRes.status, 200);
  assert.equal(inviteInfoRes.data.invite.staffEmail, staffEmail);

  const staffChosenPassword = 'Staff@Secure2026!';
  const activateRes = await api('/auth/staff/activate', {
    method: 'POST',
    body: { token: rawInviteTok, password: staffChosenPassword }
  });
  assert.equal(activateRes.status, 200);

  // Single-use link must reject reuse
  const reuseActivateRes = await api('/auth/staff/activate', {
    method: 'POST',
    body: { token: rawInviteTok, password: staffChosenPassword }
  });
  assert.equal(reuseActivateRes.status, 400);

  // 2b. Resend invite link blocked for unauthorized role
  const vendorMailAttempt = await api(`/staff/${orgAssign.data.assignment._id}/resend-invite`, {
    method: 'POST',
    token: vendorAuth.accessToken,
    body: { customMessage: 'Unauthorized' }
  });
  assert.equal(vendorMailAttempt.status, 403);

  const mailCredsRes = await api(`/staff/${orgAssign.data.assignment._id}/resend-invite`, {
    method: 'POST',
    token: orgAuth.accessToken,
    body: { customMessage: 'Report at Box Office Counter 1 at 08:15 AM.' }
  });
  assert.equal(mailCredsRes.status, 200);
  assert.equal(mailCredsRes.data.emailDelivery?.sent, true);

  // 3. Super Admin can also create a Ground Staff account directly
  const adminStaffEmail = `admin.staff.${Date.now()}@eventra.in`;
  const adminCreateStaff = await api('/admin/users', {
    method: 'POST',
    token: adminAuth.accessToken,
    body: {
      name: 'Neha Kulkarni',
      email: adminStaffEmail,
      password: '910482',
      role: 'staff',
      organization: 'Eventra Gate Ops',
      eventId: liveEvent._id,
      staffRole: 'Registration Desk',
      assignedGate: 'Desk B',
      counterNotes: 'VIP badge desk coverage'
    }
  });
  assert.equal(adminCreateStaff.status, 201);
  assert.equal(adminCreateStaff.data.user.role, 'staff');

  // 4. Activated staff logs in via dedicated staff login portal
  const staffLogin = await api('/auth/login/staff', {
    method: 'POST',
    body: { email: staffEmail, password: staffChosenPassword }
  });
  assert.equal(staffLogin.status, 200);
  assert.equal(staffLogin.data.user.role, 'staff');

  const staffToken = staffLogin.data.accessToken;
  const myAssignments = await api('/staff/my-assignments', { token: staffToken });
  assert.equal(myAssignments.status, 200);
  assert.ok(myAssignments.data.assignments.some((a) => a.assignedGate === 'Box Office Counter 1'));

  const tierId = openEvent.ticketTiers[0]._id;

  // 4-pre. Counter booking inside the 6-hour cutoff window must be rejected (400)
  const liveStaffAssign = await api('/staff/assign', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      eventId: liveEvent._id,
      name: 'Vikramaditya Nair',
      email: staffEmail,
      staffRole: 'Box Office / Manual Counter',
      assignedGate: 'Main Entry Desk'
    }
  });
  assert.equal(liveStaffAssign.status, 201);

  const cutoffCounterRes = await api('/staff/counter-issue', {
    method: 'POST',
    token: staffToken,
    body: {
      eventId: liveEvent._id,
      tierId: liveEvent.ticketTiers[0]._id,
      fullName: 'Cutoff Walk-in Blocked',
      phone: '+91 98111 44099',
      quantity: 1,
      paymentMethod: 'cash',
      cashCollected: true
    }
  });
  assert.equal(cutoffCounterRes.status, 400);

  // 4a. Unconfirmed Cash booking creates Pending payment + pending_payment ticket
  const pendingCashRes = await api('/staff/counter-issue', {
    method: 'POST',
    token: staffToken,
    body: {
      eventId: openEvent._id,
      tierId,
      fullName: 'Pending Cash Guest',
      phone: '+91 98111 44000',
      quantity: 1,
      paymentMethod: 'cash',
      cashCollected: false
    }
  });
  assert.equal(pendingCashRes.status, 201);
  assert.equal(pendingCashRes.data.payment.paymentStatus, 'pending');
  assert.equal(pendingCashRes.data.ticket.status, 'pending_payment');

  // Confirm Pending cash -> becomes Paid & confirmed
  const confirmCashRes = await api(`/staff/cash-payments/${pendingCashRes.data.payment._id}/confirm`, {
    method: 'POST',
    token: staffToken
  });
  assert.equal(confirmCashRes.status, 200);
  assert.equal(confirmCashRes.data.payment.paymentStatus, 'paid');
  assert.equal(confirmCashRes.data.ticket.status, 'confirmed');

  // 4b. Confirmed Counter Cash booking -> checked_in immediately
  const issueRes = await api('/staff/counter-issue', {
    method: 'POST',
    token: staffToken,
    body: {
      eventId: openEvent._id,
      tierId,
      fullName: 'Walk-in Guest Rao',
      phone: '+91 98111 44556',
      email: 'walkin.guest@example.in',
      quantity: 1,
      collectionMode: 'cash',
      cashCollected: true,
      admitNow: true,
      counterNotes: 'Walk-in delegate verified at Box Office Counter 1'
    }
  });
  assert.equal(issueRes.status, 201);
  assert.equal(issueRes.data.ticket.status, 'checked_in');
  assert.ok(issueRes.data.ticket.ticketCode);
  assert.ok(issueRes.data.ticket.qrDataUrl);
  assert.equal(issueRes.data.payment.taxAmount, 0, 'Manual counter booking must exclude GST');
  assert.equal(issueRes.data.payment.platformFee, 0);
  assert.equal(issueRes.data.payment.platformCommission, 0);
  assert.equal(issueRes.data.payment.collectedInto, 'ORGANIZER_DIRECT_ACCOUNT');
  assert.equal(issueRes.data.payment.settlementStatus, 'direct_to_organizer');
  assert.equal(issueRes.data.payment.organizerNetShare, issueRes.data.payment.totalAmount);
  assert.equal(issueRes.data.billingSummary?.gstExcluded, true);

  const orgTreasuryRes = await api('/payments/organizer/treasury', { token: orgAuth.accessToken });
  assert.equal(orgTreasuryRes.status, 200);
  assert.ok(orgTreasuryRes.data.treasury.directCounterCollected >= issueRes.data.payment.totalAmount);

  const orgCollectionsRes = await api(`/payments/organizer/collections?eventId=${openEvent._id}&method=cash`, {
    token: orgAuth.accessToken
  });
  assert.equal(orgCollectionsRes.status, 200);
  assert.ok(orgCollectionsRes.data.summary.confirmedCashCollected >= issueRes.data.payment.totalAmount);

  const lookupRes = await api(`/staff/counter-lookup?eventId=${openEvent._id}&q=Walk-in`, {
    token: staffToken
  });
  assert.equal(lookupRes.status, 200);
  assert.ok(lookupRes.data.tickets.some((t) => t.ticketCode === issueRes.data.ticket.ticketCode));

  // 5. Revoking staff access invalidates their active session immediately
  const revokeRes = await api(`/staff/${orgAssign.data.assignment._id}/revoke`, {
    method: 'POST',
    token: orgAuth.accessToken,
    body: { reason: 'End of shift test' }
  });
  assert.equal(revokeRes.status, 200);

  const postRevokeCall = await api('/staff/my-assignments', { token: staffToken });
  assert.equal(postRevokeCall.status, 401);
});

test('Security hardening: blocks ReDoS search queries, media path traversal, unauthenticated webhook spoofs, and OTP brute force', async () => {
  // 1. ReDoS payload safely escaped on public and admin search routes
  const redosEvents = await api('/events?search=(a%2B)%2B%24');
  assert.equal(redosEvents.status, 200);

  const redosUsers = await api('/admin/users?search=(a%2B)%2B%24', { token: adminAuth.accessToken });
  assert.equal(redosUsers.status, 200);

  // 2. Path traversal attempt on media route must be blocked
  const traversalRes = await api('/auth/media/..%2F..%2F.env');
  assert.equal(traversalRes.status, 400);

  // 3. Razorpay webhook with missing/invalid HMAC signature must fail closed (401/503)
  const webhookSpoof = await api('/payments/webhook/razorpay', {
    method: 'POST',
    body: { event: 'payment.captured', payload: { payment: { entity: { order_id: 'order_spoof_123' } } } }
  });
  assert.ok([401, 503].includes(webhookSpoof.status), `Expected 401/503 on unsigned webhook, got ${webhookSpoof.status}`);

  // 4. OTP brute-force lockout after 5 invalid attempts
  await api('/auth/forgot-password', {
    method: 'POST',
    body: { email: attendeeAuth.user.email }
  });
  for (let i = 0; i < 4; i += 1) {
    const attempt = await api('/auth/verify-reset-otp', {
      method: 'POST',
      body: { email: attendeeAuth.user.email, otp: '000000' }
    });
    assert.equal(attempt.status, 400);
  }
  const lockedAttempt = await api('/auth/verify-reset-otp', {
    method: 'POST',
    body: { email: attendeeAuth.user.email, otp: '000000' }
  });
  assert.equal(lockedAttempt.status, 429);
});

test('Partner pay-first funnel, post-payment KYC upload, differential upgrade, and Super Admin financial/vendor governance work end-to-end', async () => {
  const pkgOrgEmail = `pkg.org.${Date.now()}@eventra.in`;

  // Partner registration without email OTP verification must fail (400)
  const unverifiedRes = await api('/auth/partner-register', {
    method: 'POST',
    body: {
      role: 'organizer',
      name: 'Riya Malhotra',
      email: pkgOrgEmail,
      password: 'StageCraft@2026',
      organization: 'StageCraft India Pvt Ltd',
      planKey: 'starter',
      bankDetails: { bankName: 'HDFC', ifscCode: 'HDFC0000142', accountNumber: '1234567890' }
    }
  });
  assert.equal(unverifiedRes.status, 400);

  // Send & verify registration OTP via email
  const sendOtpRes = await api('/auth/send-registration-otp', {
    method: 'POST',
    body: { email: pkgOrgEmail, name: 'Riya Malhotra', role: 'organizer' }
  });
  assert.equal(sendOtpRes.status, 200);
  assert.ok(sendOtpRes.data.devPreviewOtp, 'OTP should be generated in local test mode');

  const verifyOtpRes = await api('/auth/verify-registration-otp', {
    method: 'POST',
    body: { email: pkgOrgEmail, otp: sendOtpRes.data.devPreviewOtp }
  });
  assert.equal(verifyOtpRes.status, 200);
  assert.ok(verifyOtpRes.data.verificationToken);

  const regRes = await api('/auth/partner-register', {
    method: 'POST',
    body: {
      role: 'organizer',
      name: 'Riya Malhotra',
      email: pkgOrgEmail,
      password: 'StageCraft@2026',
      organization: 'StageCraft India Pvt Ltd',
      planKey: 'starter',
      bankDetails: { bankName: 'HDFC', ifscCode: 'HDFC0000142', accountNumber: '1234567890' },
      verificationToken: verifyOtpRes.data.verificationToken
    }
  });
  assert.equal(regRes.status, 201);
  assert.equal(regRes.data.requiresSubscriptionPayment, true);
  assert.equal(regRes.data.user.partnerPlan.planKey, 'starter');
  assert.equal(regRes.data.user.partnerPlan.status, 'pending_payment');

  const pkgToken = regRes.data.accessToken;

  // Uploading KYC before paying subscription fee must be blocked (403)
  const kycBeforePay = await api('/auth/resubmit-kyc', {
    method: 'POST',
    token: pkgToken,
    body: {
      kycDocuments: [
        { docType: 'Company PAN', docNumber: 'AABCS1234D', fileName: 'pan.pdf' },
        { docType: 'GSTIN Registration', docNumber: '27AABCS1234D1Z5', fileName: 'gst.pdf' }
      ]
    }
  });
  assert.equal(kycBeforePay.status, 403);

  // Admin cannot approve partner until subscription fee paid & 2+ KYC docs uploaded
  const prematureApprove = await api(`/admin/users/${regRes.data.user._id}/kyc`, {
    method: 'PATCH',
    token: adminAuth.accessToken,
    body: { decision: 'approved', reason: 'Attempt before payment' }
  });
  assert.equal(prematureApprove.status, 400);

  // Partner pays initial Starter subscription -> unlocks KYC upload
  const initOrder = await api('/payments/create-order', {
    method: 'POST',
    token: pkgToken,
    body: { planKey: 'starter', paymentMethod: 'razorpay' }
  });
  assert.equal(initOrder.status, 201);
  assert.equal(initOrder.data.amount, 5899);

  const initVerify = await api('/payments/verify', {
    method: 'POST',
    token: pkgToken,
    body: {
      paymentId: initOrder.data.paymentId,
      orderToken: initOrder.data.orderToken,
      paymentMethod: 'razorpay'
    }
  });
  assert.equal(initVerify.status, 200);
  assert.equal(initVerify.data.partnerPlan.status, 'active');

  // Now partner uploads 2 KYC documents after subscription payment
  const kycAfterPay = await api('/auth/resubmit-kyc', {
    method: 'POST',
    token: pkgToken,
    body: {
      kycDocuments: [
        { docType: 'Company PAN', docNumber: 'AABCS1234D', fileName: 'pan.pdf' },
        { docType: 'GSTIN Registration', docNumber: '27AABCS1234D1Z5', fileName: 'gst.pdf' }
      ]
    }
  });
  assert.equal(kycAfterPay.status, 200);

  const approveOrg = await api(`/admin/users/${regRes.data.user._id}/kyc`, {
    method: 'PATCH',
    token: adminAuth.accessToken,
    body: { decision: 'approved', reason: 'Package payment & KYC verified' }
  });
  assert.equal(approveOrg.status, 200);

  // Post-login differential upgrade from Starter (4999) to Pro (14999) pays remaining 10000 + 18% GST = 11800
  const upgradeOrd = await api('/payments/create-order', {
    method: 'POST',
    token: pkgToken,
    body: { planKey: 'pro', paymentMethod: 'razorpay' }
  });
  assert.equal(upgradeOrd.status, 201);
  assert.equal(upgradeOrd.data.upgradeQuote.isUpgrade, true);
  assert.equal(upgradeOrd.data.upgradeQuote.creditedAmount, 4999);
  assert.equal(upgradeOrd.data.upgradeQuote.remainingSubtotal, 10000);
  assert.equal(upgradeOrd.data.amount, 11800);

  const verifiedUpgrade = await api('/payments/verify', {
    method: 'POST',
    token: pkgToken,
    body: {
      paymentId: upgradeOrd.data.paymentId,
      orderToken: upgradeOrd.data.orderToken,
      paymentMethod: 'razorpay'
    }
  });
  assert.equal(verifiedUpgrade.status, 200);
  assert.equal(verifiedUpgrade.data.partnerPlan.planKey, 'pro');
  assert.equal(verifiedUpgrade.data.partnerPlan.maxEvents, 25);
  assert.equal(verifiedUpgrade.data.partnerPlan.commissionPercent, 3);

  // Super Admin financial hub loads unified money flow, subscriptions, and vendor contracts
  const hubRes = await api('/admin/financial-hub', { token: adminAuth.accessToken });
  assert.equal(hubRes.status, 200);
  assert.ok(hubRes.data.moneyFlow.subscriptionRevenue >= 17699);
  assert.deepEqual(hubRes.data.plans.vendorPlans, []);

  // Vendors register with zero subscription fee, go directly to KYC, and follow Super Admin commission %
  const freeVenEmail = `free.vendor.${Date.now()}@eventra.in`;
  const venOtpSend = await api('/auth/send-registration-otp', {
    method: 'POST',
    body: { email: freeVenEmail, name: 'Kiran Stageworks', role: 'vendor' }
  });
  assert.equal(venOtpSend.status, 200);
  const venOtpVerify = await api('/auth/verify-registration-otp', {
    method: 'POST',
    body: { email: freeVenEmail, otp: venOtpSend.data.devPreviewOtp }
  });
  const venReg = await api('/auth/partner-register', {
    method: 'POST',
    body: {
      role: 'vendor',
      name: 'Kiran Stageworks',
      email: freeVenEmail,
      password: 'VendorFree@2026',
      organization: 'Kiran Stageworks India',
      verificationToken: venOtpVerify.data.verificationToken
    }
  });
  assert.equal(venReg.status, 201);
  assert.equal(venReg.data.requiresSubscriptionPayment, false);
  assert.equal(venReg.data.user.partnerPlan?.planKey, undefined);

  const assignVendorPlan = await api(`/admin/users/${venReg.data.user._id}/plan`, {
    method: 'PATCH',
    token: adminAuth.accessToken,
    body: { planKey: 'starter' }
  });
  assert.equal(assignVendorPlan.status, 400);

  const outboundVendorPay = await api('/payments/create-order', {
    method: 'POST',
    token: vendorAuth.accessToken,
    body: { vendorTaskId: new mongoose.Types.ObjectId().toString(), paymentMethod: 'razorpay' }
  });
  assert.equal(outboundVendorPay.status, 400);
});

test('Role-separated login portals enforce backend role isolation and draft/scheduled/published locks', async () => {
  // 1. Organisers, Vendors, and Super Admins cannot log in via normal customer login
  const [orgViaUser, vendorViaUser, adminViaUser, attendeeViaOrg] = await Promise.all([
    api('/auth/login', { method: 'POST', body: { email: orgAuth.user.email, password: credentials.organizerPassword } }),
    api('/auth/login/user', { method: 'POST', body: { email: vendorAuth.user.email, password: credentials.vendorPassword } }),
    api('/auth/login', { method: 'POST', body: { email: adminAuth.user.email, password: credentials.adminPassword } }),
    api('/auth/login/organizer', { method: 'POST', body: { email: attendeeAuth.user.email, password: credentials.attendeePassword } })
  ]);
  assert.equal(orgViaUser.status, 403);
  assert.equal(vendorViaUser.status, 403);
  assert.equal(adminViaUser.status, 403);
  assert.equal(attendeeViaOrg.status, 403);

  // 2. Draft event -> editable -> Scheduled -> auto-published -> locked read-only
  const now = Date.now();
  const draftRes = await api('/events', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: {
      title: 'Lifecycle Summit Draft',
      description: 'Draft testing description',
      category: 'AI & Tech',
      mode: 'in-person',
      status: 'draft',
      startDate: new Date(now + 48 * 3600_000).toISOString(),
      endDate: new Date(now + 56 * 3600_000).toISOString(),
      venue: { name: 'Custom Hall X', city: 'Pune' },
      seatMap: {
        enabled: true,
        stageLabel: 'CUSTOM STAGE',
        layoutType: 'open-floor',
        sections: [{ name: 'Custom Zone A', tierName: 'Custom Zone A', color: 'cyan', price: 999, rowLabels: ['Z'], seatsPerRow: 6 }]
      }
    }
  });
  assert.equal(draftRes.status, 201);
  const createdId = draftRes.data.event._id;

  // Draft must NOT be visible to public / attendees
  const publicViewDraft = await api(`/events/${createdId}`, { token: attendeeAuth.accessToken });
  assert.equal(publicViewDraft.status, 404);

  // Schedule for future publish
  const schedRes = await api(`/events/${createdId}`, {
    method: 'PUT',
    token: orgAuth.accessToken,
    body: {
      status: 'scheduled',
      publishedAt: new Date(now + 3600_000).toISOString(),
      title: 'Lifecycle Summit Scheduled'
    }
  });
  assert.equal(schedRes.status, 200);
  assert.equal(schedRes.data.event.status, 'scheduled');

  // Simulate publishing timestamp arriving while app was closed, then attempt edit -> rejected
  await Event.updateOne({ _id: createdId }, { $set: { publishedAt: new Date(now - 2000) } });
  const editAfterPublish = await api(`/events/${createdId}`, {
    method: 'PUT',
    token: orgAuth.accessToken,
    body: { title: 'Blocked Mutation' }
  });
  assert.equal(editAfterPublish.status, 400);
  assert.equal(editAfterPublish.data.message, 'This event has already been published and can no longer be edited.');

  // Now visible publicly as published
  const publicViewPublished = await api(`/events/${createdId}`);
  assert.equal(publicViewPublished.status, 200);
  assert.equal(publicViewPublished.data.event.status, 'published');
});

test('Strict organiser & organisation isolation blocks cross-org venues, coupons, bulk passes, QR scans, and analytics', async () => {
  // Create a second independent approved Organiser (Org B) with a locked venue
  const orgBEmail = `orgb.isolation.${Date.now()}@eventra.in`;
  const orgBPass = 'OrgB@Secure123';
  const orgBDoc = await User.create({
    name: 'Nikhil Deshpande',
    email: orgBEmail,
    password: orgBPass,
    role: ROLES.ORGANIZER,
    verificationStatus: 'approved',
    organization: 'BKC Live Arts & Culture',
    assignedVenue: { name: 'Jio World Garden, BKC', city: 'Mumbai', address: 'BKC, Mumbai' }
  });
  const orgBLogin = await api('/auth/login/organizer', {
    method: 'POST',
    body: { email: orgBEmail, password: orgBPass }
  });
  assert.equal(orgBLogin.status, 200);
  const orgBToken = orgBLogin.data.accessToken;

  // 1. Organiser with an assignedVenue cannot create events at a different venue; platform rejects hybrid/virtual modes
  const [rejectHybrid, rejectVirtual, crossVenueCreate] = await Promise.all([
    api('/events', {
      method: 'POST',
      token: orgBToken,
      body: {
        title: 'Hybrid Not Allowed',
        description: 'Should be rejected',
        category: 'Music & Culture',
        mode: 'hybrid',
        status: 'draft',
        startDate: new Date(Date.now() + 72 * 3600_000).toISOString(),
        endDate: new Date(Date.now() + 76 * 3600_000).toISOString(),
        venue: { name: 'Jio World Garden, BKC', city: 'Mumbai' }
      }
    }),
    api('/events', {
      method: 'POST',
      token: orgBToken,
      body: {
        title: 'Virtual Not Allowed',
        description: 'Should be rejected',
        category: 'Music & Culture',
        mode: 'virtual',
        status: 'draft',
        startDate: new Date(Date.now() + 72 * 3600_000).toISOString(),
        endDate: new Date(Date.now() + 76 * 3600_000).toISOString(),
        venue: { name: 'Jio World Garden, BKC', city: 'Mumbai' }
      }
    }),
    api('/events', {
      method: 'POST',
      token: orgBToken,
      body: {
        title: 'Unauthorized Delhi Show',
        description: 'Should be rejected due to venue lock',
        category: 'Music & Culture',
        mode: 'in-person',
        status: 'draft',
        startDate: new Date(Date.now() + 72 * 3600_000).toISOString(),
        endDate: new Date(Date.now() + 76 * 3600_000).toISOString(),
        venue: { name: 'Bharat Mandapam Convention Centre', city: 'New Delhi' }
      }
    })
  ]);
  assert.equal(rejectHybrid.status, 400);
  assert.equal(rejectVirtual.status, 400);
  assert.equal(crossVenueCreate.status, 403);

  // Create valid event under Org B's authorised venue
  const orgBEventRes = await api('/events', {
    method: 'POST',
    token: orgBToken,
    body: {
      title: 'Mumbai Isolated Jazz Night',
      description: 'Strictly scoped to BKC Live Arts & Culture',
      category: 'Music & Culture',
      mode: 'in-person',
      status: 'published',
      startDate: new Date(Date.now() + 96 * 3600_000).toISOString(),
      endDate: new Date(Date.now() + 100 * 3600_000).toISOString(),
      venue: { name: 'Jio World Garden, BKC', city: 'Mumbai' },
      ticketTiers: [{ name: 'General', price: 1500, capacity: 50 }],
      promoCodes: [{ code: 'ORGB20', discountType: 'percentage', discountValue: 20, maxUses: 10, active: true }]
    }
  });
  assert.equal(orgBEventRes.status, 201);
  const orgBEventId = orgBEventRes.data.event._id;

  // Book an attendee ticket on Org B's event so we can verify QR check-in isolation
  const orgBBook = await api('/tickets/book', {
    method: 'POST',
    token: attendeeAuth.accessToken,
    body: { eventId: orgBEventId, tierId: orgBEventRes.data.event.ticketTiers[0]._id, quantity: 1 }
  });
  assert.equal(orgBBook.status, 201);
  const orgBTicketCode = orgBBook.data.ticket.ticketCode;

  // 2. Meridian Live India (Org A) MUST only see its own events, never Org B's workspace
  const orgAEvs = await api('/events?organizer=me&status=all', { token: orgAuth.accessToken });
  assert.equal(orgAEvs.status, 200);
  assert.ok(!(orgAEvs.data.events || []).some((e) => String(e._id) === String(orgBEventId)));

  const queryOtherOrg = await api(`/events?organizer=${orgBDoc._id}&status=all`, { token: orgAuth.accessToken });
  assert.equal(queryOtherOrg.status, 403);

  // 3. Org A is blocked (403) from Org B coupons, bulk passes, QR verification, check-in, attendees & analytics
  const [listCoupons, addCoupon, bulkCross, qrVerifyCross, qrCheckinCross, attendeesCross, analyticsCross] = await Promise.all([
    api(`/events/${orgBEventId}/promos`, { token: orgAuth.accessToken }),
    api(`/events/${orgBEventId}/promos`, {
      method: 'POST',
      token: orgAuth.accessToken,
      body: { code: 'HIJACK50', discountType: 'percentage', discountValue: 50 }
    }),
    api('/tickets/bulk-book', {
      method: 'POST',
      token: orgAuth.accessToken,
      body: { organizerId: orgBDoc.organizerId, eventId: orgBEventId, quantity: 5 }
    }),
    api('/tickets/verify-qr', {
      method: 'POST',
      token: orgAuth.accessToken,
      body: { codeOrPayload: orgBTicketCode, eventId: orgBEventId }
    }),
    api('/tickets/check-in', {
      method: 'POST',
      token: orgAuth.accessToken,
      body: { codeOrPayload: orgBTicketCode, eventId: orgBEventId }
    }),
    api(`/tickets/event/${orgBEventId}/attendees`, { token: orgAuth.accessToken }),
    api(`/events/analytics/summary?eventId=${orgBEventId}`, { token: orgAuth.accessToken })
  ]);

  assert.equal(listCoupons.status, 403);
  assert.equal(addCoupon.status, 403);
  assert.equal(bulkCross.status, 403);
  assert.equal(qrVerifyCross.status, 403);
  assert.equal(qrCheckinCross.status, 403);
  assert.equal(attendeesCross.status, 403);
  assert.equal(analyticsCross.status, 403);

  // Even if Org A selects its OWN event and scans Org B's QR ticket, backend rejects 403 without leaking Org B event details
  const orgAMyEventId = (orgAEvs.data.events || [])[0]?._id;
  const qrCrossScanUnderOwnEvent = await api('/tickets/verify-qr', {
    method: 'POST',
    token: orgAuth.accessToken,
    body: { codeOrPayload: orgBTicketCode, eventId: orgAMyEventId }
  });
  assert.equal(qrCrossScanUnderOwnEvent.status, 403);

  // Org B can verify its own QR ticket on its own event
  const qrOwnOk = await api('/tickets/verify-qr', {
    method: 'POST',
    token: orgBToken,
    body: { codeOrPayload: orgBTicketCode, eventId: orgBEventId }
  });
  assert.equal(qrOwnOk.status, 200);
  assert.equal(qrOwnOk.data.valid, true);

  // 4. Org A is strictly blocked (403) from Org B's staff roster, staff activity & vendor RFP/task scoping
  const [rosterCross, activityCross, vendorTasksCross, vendorRfpsCross, createRfpCross, createVendorTaskCross] = await Promise.all([
    api(`/staff/roster?eventId=${orgBEventId}`, { token: orgAuth.accessToken }),
    api(`/staff/activity?eventId=${orgBEventId}`, { token: orgAuth.accessToken }),
    api(`/vendors/tasks?eventId=${orgBEventId}`, { token: orgAuth.accessToken }),
    api(`/vendors/rfps?eventId=${orgBEventId}`, { token: orgAuth.accessToken }),
    api('/vendors/rfps', {
      method: 'POST',
      token: orgAuth.accessToken,
      body: { eventId: orgBEventId, deliverableTitle: 'Unauthorized RFP', budgetEstimate: 50000 }
    }),
    api('/vendors/tasks', {
      method: 'POST',
      token: orgAuth.accessToken,
      body: { eventId: orgBEventId, deliverableTitle: 'Unauthorized Work Order', contractType: 'service_payout' }
    })
  ]);
  assert.equal(rosterCross.status, 403);
  assert.equal(activityCross.status, 403);
  assert.equal(vendorTasksCross.status, 403);
  assert.equal(vendorRfpsCross.status, 403);
  assert.equal(createRfpCross.status, 403);
  assert.equal(createVendorTaskCross.status, 403);

  // 5. Custom categories work seamlessly end-to-end (create + public filter)
  const customCatEvent = await api('/events', {
    method: 'POST',
    token: orgBToken,
    body: {
      title: 'Mumbai OceanTech Showcase',
      description: 'Custom category end-to-end test',
      category: 'OceanTech & Sustainability',
      mode: 'in-person',
      status: 'published',
      startDate: new Date(Date.now() + 120 * 3600_000).toISOString(),
      endDate: new Date(Date.now() + 126 * 3600_000).toISOString(),
      venue: { name: 'Jio World Garden, BKC', city: 'Mumbai' },
      ticketTiers: [{ name: 'Delegate Pass', price: 1200, capacity: 40 }]
    }
  });
  assert.equal(customCatEvent.status, 201);
  assert.equal(customCatEvent.data.event.category, 'OceanTech & Sustainability');

  const customCatList = await api('/events?category=OceanTech+%26+Sustainability');
  assert.equal(customCatList.status, 200);
  assert.ok((customCatList.data.events || []).some((e) => e.title === 'Mumbai OceanTech Showcase'));

  // 6. Contact Us & Super Admin <-> Organiser Complaint Resolver (with strict org-to-org thread isolation)
  const contactRes = await api('/auth/contact', {
    method: 'POST',
    body: {
      name: 'Ramesh Verma',
      email: 'ramesh@example.in',
      topic: 'Ticket Booking & Refunds',
      reference: orgBTicketCode,
      message: 'Gate scanner delayed at BKC entrance for 5 minutes.'
    }
  });
  assert.equal(contactRes.status, 201);

  const adminInqList = await api('/admin/inquiries', { token: adminAuth.accessToken });
  assert.equal(adminInqList.status, 200);
  const createdInq = (adminInqList.data.inquiries || []).find(
    (q) => q.referenceId === contactRes.data.referenceId
  );
  assert.ok(createdInq, 'Contact inquiry must appear in Super Admin dashboard');

  const routeToOrgB = await api(`/admin/inquiries/${createdInq._id}`, {
    method: 'PATCH',
    token: adminAuth.accessToken,
    body: { relatedOrganizerId: String(orgBDoc._id), status: 'in_progress' }
  });
  assert.equal(routeToOrgB.status, 200);

  // Org A cannot read or reply on Org B's assigned complaint thread (403)
  const [orgAList, orgAReplyBlocked, orgBReplyOk, adminResolveOk] = await Promise.all([
    api('/inquiries/organizer/my', { token: orgAuth.accessToken }),
    api(`/inquiries/${createdInq._id}/messages`, {
      method: 'POST',
      token: orgAuth.accessToken,
      body: { text: 'Trying to access Org B complaint' }
    }),
    api(`/inquiries/${createdInq._id}/messages`, {
      method: 'POST',
      token: orgBToken,
      body: { text: 'Added extra handheld gate scanner and apologized to attendee.' }
    }),
    api(`/admin/inquiries/${createdInq._id}`, {
      method: 'PATCH',
      token: adminAuth.accessToken,
      body: { status: 'resolved', adminNote: 'Resolved with BKC Live Arts gate crew.' }
    })
  ]);
  assert.equal(orgAList.status, 200);
  assert.ok(!(orgAList.data.inquiries || []).some((q) => String(q._id) === String(createdInq._id)));
  assert.equal(orgAReplyBlocked.status, 403);
  assert.equal(orgBReplyOk.status, 201);
  assert.equal(adminResolveOk.status, 200);
  assert.equal(adminResolveOk.data.inquiry.status, 'resolved');
});

test('Vendor Finance & Commission Engine: ₹0 onboarding, commission hierarchy, idempotent webhook capture, payouts, refunds & strict RBAC', async () => {
  const evRes = await api('/events');
  const openEv = (evRes.data.events || []).find((e) => e.status === 'published');
  assert.ok(openEv);

  // 1. Free (₹0) vendor onboarding & profile verification
  const dashInitial = await api('/vendor-finance/dashboard', { token: vendorAuth.accessToken });
  assert.equal(dashInitial.status, 200);
  assert.equal(dashInitial.data.registrationFeeInr, 0);
  assert.equal(dashInitial.data.profile.registrationFeePaise, 0);

  // RBAC: Organizer, Attendee, and Ground Staff cannot access vendor financial dashboard or admin commission rules
  const [orgBlocked, attBlocked, staffBlockedAdmin] = await Promise.all([
    api('/vendor-finance/dashboard', { token: orgAuth.accessToken }),
    api('/vendor-finance/dashboard', { token: attendeeAuth.accessToken }),
    api('/vendor-finance/admin/overview', { token: vendorAuth.accessToken })
  ]);
  assert.equal(orgBlocked.status, 403);
  assert.equal(attBlocked.status, 403);
  assert.equal(staffBlockedAdmin.status, 403);

  // Cross-vendor isolation: Second vendor cannot read primary vendor financial records
  const secEmail = `vendor.isolated.${Date.now()}@eventra.in`;
  const otpSend = await api('/auth/send-registration-otp', { method: 'POST', body: { email: secEmail, portal: 'partner' } });
  const otpVerify = await api('/auth/verify-registration-otp', {
    method: 'POST',
    body: { email: secEmail, otp: otpSend.data.devPreviewOtp }
  });
  const ven2Reg = await api('/auth/partner-register', {
    method: 'POST',
    body: {
      role: 'vendor',
      name: 'Second Vendor',
      email: secEmail,
      password: 'VendorIso@2026',
      organization: 'Iso Stage Craft',
      verificationToken: otpVerify.data.verificationToken
    }
  });
  assert.equal(ven2Reg.status, 201);
  assert.equal(ven2Reg.data.requiresSubscriptionPayment, false);
  await User.updateOne({ _id: ven2Reg.data.user._id }, { $set: { verificationStatus: 'approved' } });

  const ven2CrossDash = await api(`/vendor-finance/dashboard?vendorId=${vendorAuth.user._id}`, {
    token: ven2Reg.data.accessToken
  });
  assert.equal(ven2CrossDash.status, 403);

  // 2. Super Admin configures Platform Default (4%), Event Override (7%), and Vendor Override (₹250 fixed) with audit logging
  const setDefault = await api('/vendor-finance/admin/commission-rules', {
    method: 'PUT',
    token: adminAuth.accessToken,
    body: { scope: 'platform_default', commissionType: 'percentage', percentageRate: 4, gatewayFeePercent: 2, minPayoutInr: 100 }
  });
  assert.equal(setDefault.status, 200);

  const setEventRule = await api('/vendor-finance/admin/commission-rules', {
    method: 'PUT',
    token: adminAuth.accessToken,
    body: { scope: 'event', eventId: openEv._id, commissionType: 'percentage', percentageRate: 7, notes: 'Prime event rate' }
  });
  assert.equal(setEventRule.status, 200);

  const setVendorRule = await api('/vendor-finance/admin/commission-rules', {
    method: 'PUT',
    token: adminAuth.accessToken,
    body: { scope: 'vendor', vendorId: vendorAuth.user._id, commissionType: 'fixed', fixedAmountInr: 250, notes: 'Fixed vendor agreement' }
  });
  assert.equal(setVendorRule.status, 200);

  const auditEntries = await AuditLog.find({ action: 'COMMISSION_RULE_UPDATED' });
  assert.ok(auditEntries.length >= 3);

  // 3. Failed & Cancelled orders must charge strictly ₹0 commission
  const failOrd = await api('/vendor-finance/payments/create-order', {
    method: 'POST',
    token: attendeeAuth.accessToken,
    body: {
      vendorId: vendorAuth.user._id,
      eventId: openEv._id,
      amountInr: 1000,
      orderReference: 'ORD-FAIL-01',
      idempotencyKey: 'idem_fail_01'
    }
  });
  assert.equal(failOrd.status, 201);
  const failedRes = await api(`/vendor-finance/payments/${failOrd.data.paymentId}/fail`, {
    method: 'POST',
    token: attendeeAuth.accessToken,
    body: { status: 'failed', reason: 'Insufficient funds' }
  });
  assert.equal(failedRes.status, 200);
  assert.equal(failedRes.data.transaction.paymentStatus, 'failed');
  assert.equal(failedRes.data.transaction.commissionAmountPaise, 0);

  // 4. Create Idempotent Vendor Order -> Capture via signed Razorpay webhook -> Verify replay idempotency & snapshot freeze
  const idemKey = `idem_vtx_cap_${Date.now()}`;
  const ord1 = await api('/vendor-finance/payments/create-order', {
    method: 'POST',
    token: attendeeAuth.accessToken,
    body: {
      vendorId: vendorAuth.user._id,
      eventId: openEv._id,
      amountInr: 5000,
      orderType: 'vendor_order',
      orderReference: 'ORD-LIVE-5000',
      idempotencyKey: idemKey
    }
  });
  assert.equal(ord1.status, 201);

  const ordReplay = await api('/vendor-finance/payments/create-order', {
    method: 'POST',
    token: attendeeAuth.accessToken,
    body: {
      vendorId: vendorAuth.user._id,
      eventId: openEv._id,
      amountInr: 5000,
      idempotencyKey: idemKey
    }
  });
  assert.equal(ordReplay.status, 200);
  assert.equal(ordReplay.data.transactionId, ord1.data.transactionId);

  const gwPayId = `pay_vtx_wh_${Date.now()}`;
  const whPayload = JSON.stringify({
    event: 'payment.captured',
    payload: { payment: { entity: { id: gwPayId, order_id: ord1.data.orderId, method: 'upi' } } }
  });
  const whSig = crypto
    .createHmac('sha256', env.razorpayWebhookSecret || env.razorpayKeySecret)
    .update(whPayload)
    .digest('hex');

  const wh1 = await fetch(`${baseUrl}/api/payments/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': whSig },
    body: whPayload
  });
  assert.equal(wh1.status, 200);
  const wh1Json = await wh1.json();
  assert.equal(wh1Json.scope, 'vendor_transaction');
  assert.equal(wh1Json.idempotentReplay, false);

  // Duplicate webhook replay must NOT duplicate ledger entries or commissions
  const wh2 = await fetch(`${baseUrl}/api/payments/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': whSig },
    body: whPayload
  });
  const wh2Json = await wh2.json();
  assert.equal(wh2Json.idempotentReplay, true);

  // Verify fixed ₹250 vendor-specific commission won priority over 7% event override & 4% default
  const txInspect = await api(`/vendor-finance/transactions/${ord1.data.paymentId}`, { token: vendorAuth.accessToken });
  assert.equal(txInspect.status, 200);
  assert.equal(txInspect.data.transaction.grossAmountPaise, 500000);
  assert.equal(txInspect.data.transaction.commissionAmountPaise, 25000);
  assert.equal(txInspect.data.transaction.gatewayFeePaise, 10000);
  assert.equal(txInspect.data.transaction.vendorNetAmountPaise, 465000);
  assert.equal(txInspect.data.transaction.commissionSnapshot.scope, 'vendor');

  // Removing vendor override must fall back to 7% Event Override WITHOUT mutating historical transaction snapshot
  await api(`/vendor-finance/admin/commission-rules/${setVendorRule.data.rule._id}`, {
    method: 'DELETE',
    token: adminAuth.accessToken
  });
  const txAfterRuleChange = await api(`/vendor-finance/transactions/${ord1.data.paymentId}`, { token: vendorAuth.accessToken });
  assert.equal(txAfterRuleChange.data.transaction.commissionAmountPaise, 25000);

  // 5. Verified Bank & Payout lifecycle + Payout Suspension + Post-payout Refund Recoverable Debt
  const bankUpdate = await api('/vendor-finance/bank-profile', {
    method: 'PUT',
    token: vendorAuth.accessToken,
    body: {
      accountHolderName: 'RazorCloud India Pvt Ltd',
      bankName: 'ICICI Bank',
      accountNumber: '123456789012',
      ifscCode: 'ICIC0000104',
      upiId: 'razorcloud@icici'
    }
  });
  assert.equal(bankUpdate.status, 200);
  assert.equal(bankUpdate.data.profile.bankVerificationStatus, 'pending_verification');

  // Unverified bank must block payout (400)
  const blockedPayout = await api('/vendor-finance/payouts/request', {
    method: 'POST',
    token: vendorAuth.accessToken,
    body: { amountInr: 4650 }
  });
  assert.equal(blockedPayout.status, 400);

  await api(`/vendor-finance/admin/vendors/${vendorAuth.user._id}/verify-bank`, {
    method: 'PATCH',
    token: adminAuth.accessToken,
    body: { status: 'verified' }
  });

  // Super Admin suspend blocks payout while preserving history; reactivate restores withdrawal
  await api(`/vendor-finance/admin/vendors/${vendorAuth.user._id}/payout-eligibility`, {
    method: 'PATCH',
    token: adminAuth.accessToken,
    body: { payoutEligible: false, reason: 'Compliance audit check' }
  });
  const suspendedPayoutAttempt = await api('/vendor-finance/payouts/request', {
    method: 'POST',
    token: vendorAuth.accessToken,
    body: { amountInr: 4650 }
  });
  assert.equal(suspendedPayoutAttempt.status, 403);

  await api(`/vendor-finance/admin/vendors/${vendorAuth.user._id}/payout-eligibility`, {
    method: 'PATCH',
    token: adminAuth.accessToken,
    body: { payoutEligible: true }
  });

  const reqPayout = await api('/vendor-finance/payouts/request', {
    method: 'POST',
    token: vendorAuth.accessToken,
    body: { amountInr: 4650, idempotencyKey: `idem_po_${Date.now()}` }
  });
  assert.equal(reqPayout.status, 201);

  const completePayout = await api(`/vendor-finance/admin/payouts/${reqPayout.data.payout._id}/action`, {
    method: 'POST',
    token: adminAuth.accessToken,
    body: { action: 'complete', utrReference: 'UTR-TEST-9901' }
  });
  assert.equal(completePayout.status, 200);
  assert.equal(completePayout.data.payout.status, 'completed');

  // Duplicate payout settlement must fail (400)
  const dupComplete = await api(`/vendor-finance/admin/payouts/${reqPayout.data.payout._id}/action`, {
    method: 'POST',
    token: adminAuth.accessToken,
    body: { action: 'complete' }
  });
  assert.equal(dupComplete.status, 400);

  // 6. Post-payout Partial Refund proportionally reverses commission AND records recoverable balance
  const partialRefund = await api(`/vendor-finance/admin/transactions/${ord1.data.paymentId}/refund`, {
    method: 'POST',
    token: adminAuth.accessToken,
    body: { refundAmountInr: 2500, reason: 'Partial milestone reduction', isDispute: true, idempotencyKey: `ref_p1_${Date.now()}` }
  });
  assert.equal(partialRefund.status, 200);
  assert.equal(partialRefund.data.refund.commissionReversedPaise, 12500);
  assert.ok(partialRefund.data.refund.recoverableDebtAddedPaise > 0);

  // Export CSV report works cleanly
  const exportRes = await fetch(`${baseUrl}/api/vendor-finance/export?format=csv`, {
    headers: { Authorization: `Bearer ${vendorAuth.accessToken}` }
  });
  assert.equal(exportRes.status, 200);
  const csvBody = await exportRes.text();
  assert.match(csvBody, /Transaction ID/);
  assert.match(csvBody, new RegExp(ord1.data.transactionId));
});
