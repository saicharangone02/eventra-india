import React, { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  Wand2, Plus, QrCode, TrendingUp, DollarSign, Ticket, Users,
  Megaphone, Trash2, ArrowUpRight, Sparkles, Building2, Armchair,
  UserPlus, Shield, Landmark, CreditCard, CheckCircle2, BarChart3,
  Download, FileText, Radio, MessageSquare, Link2, AlertTriangle, Upload, Mail, Send,
  Copy, Layers, Edit3, Lock, CalendarClock, Tag, Banknote, Ban, Activity, ToggleLeft, ToggleRight
} from 'lucide-react';
import { apiRequest } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useSocket } from '../context/SocketContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { GlassCard, NeonButton, StatCard, StatusBadge, Modal } from '../components/ui/GlassUI.jsx';
import { DashboardLayout } from '../components/layout/DashboardLayout.jsx';
import { AIArchitectModal } from '../components/ai/AIArchitectModal.jsx';
import { CameraQRScanner } from '../components/events/CameraQRScanner.jsx';
import { PaymentGatewayModal } from '../components/events/PaymentGatewayModal.jsx';
import { VendorMessageDrawer } from '../components/vendors/VendorMessageDrawer.jsx';
import { ComplaintThreadDrawer } from '../components/support/ComplaintThreadDrawer.jsx';
import { RevenueBarChart, CapacityRing, VelocityAreaChart } from '../components/charts/AnalyticsCharts.jsx';
import {
  formatINR,
  EVENT_IMAGE_PRESETS,
  isEventLiveNow,
  getEventLifecycle,
  hasEventBeenPublished,
  getPublishStatus,
  toDateTimeLocalValue,
  PUBLISHED_EDIT_LOCK_MESSAGE,
  getProposalWindowStatus,
  readValidatedUploadFile
} from '../utils/format.js';
import { downloadAnalyticsCSV, downloadAnalyticsPDF, downloadSowContractPDF, downloadTicketPDF } from '../utils/pdfGenerators.js';

const STAFF_PERMISSION_OPTIONS = [
  { key: 'on_location_booking', label: 'On-Location Ticket Booking' },
  { key: 'cash_collection', label: 'Cash Collection' },
  { key: 'cash_confirmation', label: 'Cash Payment Confirmation' },
  { key: 'qr_verification', label: 'QR Code Verification' },
  { key: 'attendance_management', label: 'Attendance Management' },
  { key: 'view_bookings', label: 'View Assigned Bookings' }
];

const ALL_STAFF_PERM_KEYS = STAFF_PERMISSION_OPTIONS.map((p) => p.key);

export function OrganizerDashboard() {
  const { user, refreshUser } = useAuth();
  const { socket } = useSocket();
  const { toast } = useToast();

  const [events, setEvents] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [vendors, setVendors] = useState([]);
  const [vendorTasks, setVendorTasks] = useState([]);
  const [rfps, setRfps] = useState([]);
  const [tab, setTab] = useState('events');

  // 1-Prompt AI Event Builder
  const [aiOnePrompt, setAiOnePrompt] = useState('');
  const [aiOneLoading, setAiOneLoading] = useState(false);
  const [architectOpen, setArchitectOpen] = useState(false);
  const [generatedBlueprint, setGeneratedBlueprint] = useState(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [editingEventId, setEditingEventId] = useState(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [announceOpen, setAnnounceOpen] = useState(false);
  const [pricingModal, setPricingModal] = useState(null);
  const [seatDesignerEvent, setSeatDesignerEvent] = useState(null);
  const [seatDraft, setSeatDraft] = useState({
    enabled: false,
    stageLabel: '',
    layoutType: 'custom',
    sections: []
  });

  // Check-in & Polls event selector
  const [selectedEventId, setSelectedEventId] = useState('');
  const [attendees, setAttendees] = useState([]);
  const [eventGuests, setEventGuests] = useState([]);
  const [logisticsSummary, setLogisticsSummary] = useState(null);
  const [dispatchTaskId, setDispatchTaskId] = useState('');
  const [dispatchNotes, setDispatchNotes] = useState('');
  const [dispatching, setDispatching] = useState(false);
  const [checkInCode, setCheckInCode] = useState('');
  const [polls, setPolls] = useState([]);
  const [pollForm, setPollForm] = useState({ question: '', optionsText: '' });
  const [suggestingPoll, setSuggestingPoll] = useState(false);

  const defaultStartStr = (() => {
    const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  })();
  const defaultEndStr = (() => {
    const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000 + 4 * 60 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  })();
  const defaultPublishStr = (() => {
    const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  })();
  const defaultProposalOpenStr = (() => {
    const d = new Date();
    d.setSeconds(0, 0);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  })();
  const defaultProposalCloseStr = (() => {
    const d = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  })();

  const lockedVenue = user?.assignedVenue?.name ? user.assignedVenue : null;

  const makeBlankEventForm = () => ({
    title: '',
    tagline: '',
    description: '',
    category: 'AI & Tech',
    mode: 'in-person',
    status: 'draft',
    publishedAt: defaultPublishStr,
    venueName: lockedVenue?.name || '',
    city: lockedVenue?.city || '',
    venueAddress: lockedVenue?.address || '',
    startDate: defaultStartStr,
    endDate: defaultEndStr,
    seatEnabled: false,
    stageLabel: '',
    layoutType: 'custom',
    customTiers: [{ name: '', price: 0, capacity: 100 }],
    seatSections: [],
    coverImage: EVENT_IMAGE_PRESETS[0].url
  });

  const [newEvent, setNewEvent] = useState(() => makeBlankEventForm());

  const [announceForm, setAnnounceForm] = useState({ eventId: '', title: '', message: '' });
  const [vendorForm, setVendorForm] = useState({
    eventId: '',
    vendorId: '',
    contractType: 'service_payout',
    shopCategory: 'Stage & Acoustic AV Production',
    packageTier: 'av_production',
    boothCode: 'WORK-14',
    deliverableTitle: '',
    stallRent: 45000,
    setupCost: 15000,
    securityDeposit: 0
  });

  const [rfpForm, setRfpForm] = useState({
    eventId: '',
    deliverableTitle: '',
    shopCategory: 'Stage & Acoustic AV Production',
    customShopCategory: '',
    budgetEstimate: 120000,
    deliverableNotes: '',
    proposalOpensAt: defaultProposalOpenStr,
    proposalDeadline: defaultProposalCloseStr
  });

  const [rfpWindowDrafts, setRfpWindowDrafts] = useState({});
  const [activeThreadTask, setActiveThreadTask] = useState(null);
  const [orgInquiries, setOrgInquiries] = useState([]);
  const [activeComplaint, setActiveComplaint] = useState(null);
  const [complaintForm, setComplaintForm] = useState({
    eventId: '',
    topic: 'Customer Complaint / Dispute',
    priority: 'high',
    message: ''
  });
  const [submittingComplaint, setSubmittingComplaint] = useState(false);
  const [submittingRfp, setSubmittingRfp] = useState(false);
  const [savingEvent, setSavingEvent] = useState(false);
  const [revisionDrafts, setRevisionDrafts] = useState({});
  const [orgTreasury, setOrgTreasury] = useState(null);
  const [orgPlans, setOrgPlans] = useState([]);
  const [payoutHistory, setPayoutHistory] = useState([]);
  const [pendingPlanOrder, setPendingPlanOrder] = useState(null);

  const [staffRoster, setStaffRoster] = useState([]);
  const [staffDirectory, setStaffDirectory] = useState([]);
  const [bulkOrganizerCode, setBulkOrganizerCode] = useState(user?.organizerId || '');
  const [bulkBatches, setBulkBatches] = useState([]);
  const [bulkIssuing, setBulkIssuing] = useState(false);
  const [bulkResult, setBulkResult] = useState(null);
  const [bulkRosterText, setBulkRosterText] = useState('');
  const [bulkForm, setBulkForm] = useState({
    organizerId: user?.organizerId || '',
    eventId: '',
    tierId: '',
    quantity: 10,
    issuanceMode: 'individual_passes',
    collectionMode: 'corporate_invoice',
    bulkDiscountPercent: 0,
    groupName: '',
    contactName: user?.name || '',
    contactEmail: user?.email || '',
    contactPhone: user?.phone || '',
    dietaryPreference: 'Veg',
    kitSize: 'L',
    utrOrReference: '',
    notes: ''
  });
  const [staffModalOpen, setStaffModalOpen] = useState(false);
  const [mailStaffTarget, setMailStaffTarget] = useState(null);
  const [mailStaffForm, setMailStaffForm] = useState({ customMessage: '' });
  const [mailingStaff, setMailingStaff] = useState(false);
  const [lastMailedResult, setLastMailedResult] = useState(null);
  const [staffActivity, setStaffActivity] = useState([]);
  const [editingStaffTarget, setEditingStaffTarget] = useState(null);
  const [editingStaffForm, setEditingStaffForm] = useState({
    staffRole: 'Gate Check-In Officer',
    assignedGate: '',
    shiftStart: '08:00',
    shiftEnd: '18:00',
    status: 'active',
    permissions: [...ALL_STAFF_PERM_KEYS]
  });
  const [staffForm, setStaffForm] = useState({
    mode: 'new',
    eventId: '',
    existingStaffId: '',
    name: '',
    email: '',
    phone: '',
    staffRole: 'Gate Check-In Officer',
    assignedGate: 'Gate A - Main Entry',
    shiftStart: '08:00',
    shiftEnd: '18:00',
    counterNotes: '',
    permissions: [...ALL_STAFF_PERM_KEYS],
    sendEmailNow: true
  });

  // Event-specific Coupons state
  const [eventCoupons, setEventCoupons] = useState([]);
  const [couponsLoading, setCouponsLoading] = useState(false);
  const [savingCoupon, setSavingCoupon] = useState(false);
  const [couponForm, setCouponForm] = useState({
    code: '',
    title: '',
    description: '',
    discountType: 'percentage',
    discountValue: 15,
    minBookingAmount: 0,
    maxDiscountAmount: 0,
    maxUses: 100,
    perUserLimit: 1,
    startsAt: '',
    expiresAt: '',
    active: true
  });

  // Cash vs Online Collections state
  const [collectionsReport, setCollectionsReport] = useState(null);
  const [collectionsLoading, setCollectionsLoading] = useState(false);
  const [confirmingCashId, setConfirmingCashId] = useState('');
  const [collectionFilters, setCollectionFilters] = useState({
    eventId: '',
    method: 'all',
    status: 'all',
    staffId: '',
    from: '',
    to: ''
  });

  const loadAll = useCallback(async () => {
    try {
      const [evRes, anRes, vdRes, vtRes, rfpRes, stRes, trRes, bulkRes, inqRes] = await Promise.all([
        apiRequest('/events?organizer=me&status=all'),
        apiRequest('/events/analytics/summary'),
        apiRequest('/vendors/directory'),
        apiRequest('/vendors/tasks'),
        apiRequest('/vendors/rfps'),
        apiRequest('/staff/roster'),
        apiRequest('/payments/organizer/treasury'),
        apiRequest('/tickets/bulk-history').catch(() => ({ batches: [], organizerId: user?.organizerId || '' })),
        apiRequest('/inquiries/organizer/my').catch(() => ({ inquiries: [] }))
      ]);
      const rawEvents = evRes.events || [];
      const nowMs = Date.now();
      const filteredEvents = rawEvents.filter(
        (ev) =>
          (!user?._id || String(ev.organizer?._id || ev.organizer) === String(user._id)) &&
          ev.status !== 'completed' &&
          (!ev.endDate || new Date(ev.endDate).getTime() > nowMs)
      );
      const seenEventKeys = new Set();
      const evList = filteredEvents.filter((ev) => {
        const dedupKey = `${String(ev.title || '').trim().toLowerCase()}|${new Date(ev.startDate).getTime()}`;
        if (seenEventKeys.has(ev._id) || seenEventKeys.has(dedupKey)) return false;
        seenEventKeys.add(ev._id);
        seenEventKeys.add(dedupKey);
        return true;
      });
      setEvents(evList);
      setAnalytics(anRes);
      setVendors(vdRes.vendors || []);
      setVendorTasks(vtRes.tasks || []);
      setRfps(rfpRes.rfps || []);
      setStaffRoster(stRes.assignments || []);
      setStaffDirectory(stRes.staffDirectory || []);
      setOrgTreasury(trRes.treasury || null);
      setOrgPlans(trRes.plans || []);
      setPayoutHistory(trRes.payoutHistory || []);
      setBulkBatches(bulkRes?.batches || []);
      setOrgInquiries(inqRes?.inquiries || []);
      const resolvedOrgCode = bulkRes?.organizerId || user?.organizerId || '';
      if (resolvedOrgCode) {
        setBulkOrganizerCode(resolvedOrgCode);
        setBulkForm((f) => (f.organizerId ? f : { ...f, organizerId: resolvedOrgCode }));
      }

      if (evList.length && !selectedEventId) {
        setSelectedEventId(evList[0]._id);
        setAnnounceForm((f) => ({ ...f, eventId: evList[0]._id }));
        setVendorForm((f) => ({ ...f, eventId: evList[0]._id, vendorId: vdRes.vendors?.[0]?._id || '' }));
        setRfpForm((f) => ({ ...f, eventId: evList[0]._id }));
        setStaffForm((f) => ({ ...f, eventId: evList[0]._id, existingStaffId: stRes.staffDirectory?.[0]?._id || '' }));
        const firstActiveEv = evList.find((e) => !['cancelled', 'completed'].includes(e.status)) || evList[0];
        setBulkForm((f) => ({
          ...f,
          eventId: f.eventId || firstActiveEv._id,
          tierId: f.tierId || firstActiveEv.ticketTiers?.[0]?._id || ''
        }));
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  }, [selectedEventId, toast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const loadAttendees = useCallback(async (evId) => {
    if (!evId) return;
    try {
      const res = await apiRequest(`/tickets/event/${evId}/attendees`);
      setAttendees(res.tickets || []);
      setEventGuests(res.guests || []);
      setLogisticsSummary(res.logisticsSummary || null);
    } catch {
      setAttendees([]);
      setEventGuests([]);
      setLogisticsSummary(null);
    }
  }, []);

  const loadPolls = useCallback(async (evId) => {
    if (!evId) return;
    setPolls([]);
    try {
      const res = await apiRequest(`/interactions/polls/event/${evId}`);
      setPolls(res.isLiveShow ? (res.polls || []) : []);
    } catch {
      setPolls([]);
    }
  }, []);

  const loadEventCoupons = useCallback(async (evId) => {
    if (!evId) {
      setEventCoupons([]);
      return;
    }
    setCouponsLoading(true);
    try {
      const res = await apiRequest(`/events/${evId}/promos`);
      setEventCoupons(res.promoCodes || []);
    } catch {
      setEventCoupons([]);
    } finally {
      setCouponsLoading(false);
    }
  }, []);

  const loadStaffActivity = useCallback(async () => {
    try {
      const res = await apiRequest('/staff/activity');
      setStaffActivity(res.logs || []);
    } catch {
      setStaffActivity([]);
    }
  }, []);

  const loadCollectionsReport = useCallback(async () => {
    setCollectionsLoading(true);
    try {
      const q = new URLSearchParams();
      if (collectionFilters.eventId) q.set('eventId', collectionFilters.eventId);
      if (collectionFilters.method && collectionFilters.method !== 'all') q.set('method', collectionFilters.method);
      if (collectionFilters.status && collectionFilters.status !== 'all') q.set('status', collectionFilters.status);
      if (collectionFilters.staffId) q.set('staffId', collectionFilters.staffId);
      if (collectionFilters.from) q.set('from', collectionFilters.from);
      if (collectionFilters.to) q.set('to', collectionFilters.to);
      const res = await apiRequest(`/payments/organizer/collections?${q.toString()}`);
      setCollectionsReport(res);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setCollectionsLoading(false);
    }
  }, [collectionFilters, toast]);

  useEffect(() => {
    if ((tab === 'checkin' || tab === 'guests') && selectedEventId) loadAttendees(selectedEventId);
    if (tab === 'polls' && selectedEventId) loadPolls(selectedEventId);
    if (tab === 'coupons' && selectedEventId) loadEventCoupons(selectedEventId);
    if (tab === 'staff') loadStaffActivity();
    if (tab === 'collections') loadCollectionsReport();
  }, [tab, selectedEventId, loadAttendees, loadPolls, loadEventCoupons, loadStaffActivity, loadCollectionsReport]);

  useEffect(() => {
    if (tab !== 'polls' || !selectedEventId) return undefined;
    const liveCheckTimer = setInterval(() => {
      const targetEv = events.find((e) => e._id === selectedEventId);
      if (!isEventLiveNow(targetEv)) {
        setPolls([]);
      }
    }, 10000);
    return () => clearInterval(liveCheckTimer);
  }, [tab, selectedEventId, events]);

  useEffect(() => {
    const clock = setInterval(() => setNowTick(Date.now()), 10000);
    return () => clearInterval(clock);
  }, []);

  useEffect(() => {
    if (!socket) return undefined;
    const onEventsSync = () => loadAll();
    socket.on('events:published', onEventsSync);
    socket.on('events:expired', onEventsSync);
    return () => {
      socket.off('events:published', onEventsSync);
      socket.off('events:expired', onEventsSync);
    };
  }, [socket, loadAll]);

  useEffect(() => {
    if (!socket || !selectedEventId) return;
    socket.emit('join:event', selectedEventId);
    const onPollUpdate = (updatedPoll) => {
      if (!updatedPoll?._id) return loadPolls(selectedEventId);
      const pollEvId = String(updatedPoll.event?._id || updatedPoll.event || '');
      if (pollEvId && pollEvId !== String(selectedEventId)) return;
      const targetEv = events.find((e) => e._id === selectedEventId);
      if (!isEventLiveNow(targetEv)) return;
      setPolls((prev) => {
        const exists = prev.some((p) => p._id === updatedPoll._id);
        return exists ? prev.map((p) => (p._id === updatedPoll._id ? updatedPoll : p)) : [updatedPoll, ...prev];
      });
    };
    const onAutoClosed = ({ eventId }) => {
      if (String(eventId) === String(selectedEventId)) {
        setPolls([]);
      }
    };
    socket.on('poll:updated', onPollUpdate);
    socket.on('poll:auto_closed', onAutoClosed);
    return () => {
      socket.emit('leave:event', selectedEventId);
      socket.off('poll:updated', onPollUpdate);
      socket.off('poll:auto_closed', onAutoClosed);
    };
  }, [socket, selectedEventId, loadPolls, events]);

  const handleOnePromptAI = async (e) => {
    e.preventDefault();
    if (!aiOnePrompt.trim()) {
      setArchitectOpen(true);
      return;
    }
    setAiOneLoading(true);
    try {
      const res = await apiRequest('/ai/architect', {
        method: 'POST',
        body: { concept: aiOnePrompt }
      });
      setGeneratedBlueprint(res.blueprint);
      setArchitectOpen(true);
      toast('Generated full event blueprint from your 1-line prompt!', 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setAiOneLoading(false);
    }
  };

  const handleSuggestPollAI = async () => {
    if (!selectedEventId) return;
    setSuggestingPoll(true);
    try {
      const res = await apiRequest(`/ai/suggest-poll/${selectedEventId}`, { method: 'POST' });
      setPollForm({
        question: res.question || '',
        optionsText: (res.options || []).join(', ')
      });
      toast('AI generated a poll suggestion for your event!', 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSuggestingPoll(false);
    }
  };

  const handleLaunchPoll = async (e) => {
    e.preventDefault();
    const options = pollForm.optionsText.split(',').map((s) => s.trim()).filter(Boolean);
    if (options.length < 2) {
      toast('Enter at least 2 comma-separated poll options.', 'error');
      return;
    }
    try {
      await apiRequest(`/interactions/polls/event/${selectedEventId}`, {
        method: 'POST',
        body: { question: pollForm.question, options }
      });
      setPollForm({ question: '', optionsText: '' });
      toast('Live poll launched via Socket.io!', 'success');
      loadPolls(selectedEventId);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleTogglePoll = async (pollId) => {
    try {
      await apiRequest(`/interactions/polls/${pollId}/toggle`, { method: 'PATCH' });
      toast('Poll status updated.', 'success');
      loadPolls(selectedEventId);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleAnalyzePricing = async (eventId) => {
    try {
      const res = await apiRequest(`/ai/pricing/${eventId}`);
      setPricingModal(res.analysis);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleApplyPricing = async (eventId) => {
    try {
      await apiRequest(`/ai/pricing/${eventId}/apply`, { method: 'POST' });
      toast('Dynamic Pricing applied to live ticket tiers!', 'success');
      setPricingModal(null);
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleDeleteEvent = async (eventId) => {
    try {
      await apiRequest(`/events/${eventId}`, { method: 'DELETE' });
      toast('Event deleted.', 'info');
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const openCreateEvent = () => {
    setEditingEventId(null);
    setNewEvent(makeBlankEventForm());
    setCreateOpen(true);
  };

  const openEditEvent = (ev) => {
    if (hasEventBeenPublished(ev)) {
      toast(PUBLISHED_EDIT_LOCK_MESSAGE, 'error');
      loadAll();
      return;
    }
    setEditingEventId(ev._id);
    setNewEvent({
      title: ev.title || '',
      tagline: ev.tagline || '',
      description: ev.description || '',
      category: ev.category || 'AI & Tech',
      mode: 'in-person',
      status: getPublishStatus(ev),
      publishedAt: toDateTimeLocalValue(ev.publishedAt) || defaultPublishStr,
      venueName: ev.venue?.name || '',
      city: ev.venue?.city || '',
      venueAddress: ev.venue?.address || '',
      startDate: toDateTimeLocalValue(ev.startDate) || defaultStartStr,
      endDate: toDateTimeLocalValue(ev.endDate) || defaultEndStr,
      seatEnabled: Boolean(ev.seatMap?.enabled),
      stageLabel: ev.seatMap?.stageLabel || '',
      layoutType: ev.seatMap?.layoutType || 'custom',
      customTiers: (ev.ticketTiers || []).length
        ? ev.ticketTiers.map((t) => ({ name: t.name, price: Number(t.price) || 0, capacity: Number(t.capacity) || 100 }))
        : [{ name: '', price: 0, capacity: 100 }],
      seatSections: (ev.seatMap?.sections || []).map((s) => ({
        name: s.name || '',
        color: s.color || 'cyan',
        price: Number(s.price) || 0,
        rowLabelsText: (s.rowLabels || []).join(', '),
        seatsPerRow: Number(s.seatsPerRow) || 10
      })),
      coverImage: ev.coverImage || EVENT_IMAGE_PRESETS[0].url
    });
    setCreateOpen(true);
  };

  const handleManualCreate = async (e) => {
    e.preventDefault();
    if (savingEvent) return;
    if (!newEvent.startDate || !newEvent.endDate) {
      toast('Please set both Event Start Date & Time and Event Close Date & Time.', 'error');
      return;
    }
    const start = new Date(newEvent.startDate);
    const end = new Date(newEvent.endDate);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      toast('Closing date & time must be after start date & time.', 'error');
      return;
    }
    if (newEvent.status !== 'draft' && end.getTime() <= Date.now()) {
      toast('Event closing date & time must be in the future.', 'error');
      return;
    }

    let publishedIso = null;
    if (newEvent.status === 'scheduled') {
      if (!newEvent.publishedAt) {
        toast('Please set a scheduled publishing date & time.', 'error');
        return;
      }
      const pubDate = new Date(newEvent.publishedAt);
      if (Number.isNaN(pubDate.getTime()) || pubDate.getTime() <= Date.now()) {
        toast('Scheduled publishing date & time must be strictly in the future.', 'error');
        return;
      }
      if (pubDate.getTime() >= end.getTime()) {
        toast('Scheduled publishing date & time must be before event closing time.', 'error');
        return;
      }
      publishedIso = pubDate.toISOString();
    }

    setSavingEvent(true);
    try {
      const bodyPayload = {
        title: newEvent.title,
        tagline: newEvent.tagline,
        description: newEvent.description,
        category: newEvent.category,
        mode: 'in-person',
        status: newEvent.status,
        publishedAt: newEvent.status === 'scheduled' ? publishedIso : null,
        coverImage: newEvent.coverImage,
        startDate: start.toISOString(),
        endDate: end.toISOString(),
        venue: {
          name: newEvent.venueName.trim(),
          city: newEvent.city.trim(),
          address: newEvent.venueAddress.trim(),
          country: 'India'
        }
      };

      if (newEvent.seatEnabled) {
        const builtSections = (newEvent.seatSections || [])
          .filter((s) => s.name && s.name.trim())
          .map((s) => {
            const rows = String(s.rowLabelsText || 'A').split(',').map((r) => r.trim().toUpperCase()).filter(Boolean);
            return {
              name: s.name.trim(),
              tierName: s.name.trim(),
              color: s.color || 'cyan',
              price: Math.max(0, Number(s.price) || 0),
              rowLabels: rows.length ? rows : ['A'],
              seatsPerRow: Math.max(1, Math.min(40, Number(s.seatsPerRow) || 10))
            };
          });
        if (!builtSections.length) {
          toast('Add at least 1 custom seat section or turn off reserved seating.', 'error');
          return;
        }
        bodyPayload.seatMap = {
          enabled: true,
          stageLabel: newEvent.stageLabel.trim() || 'STAGE',
          layoutType: newEvent.layoutType.trim() || 'custom',
          sections: builtSections,
          bookedSeats: []
        };
        bodyPayload.ticketTiers = builtSections.map((sec) => ({
          name: sec.name,
          price: sec.price,
          capacity: sec.rowLabels.length * sec.seatsPerRow,
          perks: [`Reserved ${sec.name} Seating`],
          color: sec.color
        }));
      } else {
        const cleanTiers = (newEvent.customTiers || [])
          .filter((t) => t.name && t.name.trim())
          .map((t) => ({
            name: t.name.trim(),
            price: Math.max(0, Number(t.price) || 0),
            capacity: Math.max(1, Number(t.capacity) || 100),
            perks: ['Event Entry'],
            color: 'cyan'
          }));
        if (!cleanTiers.length) {
          toast('Please add at least 1 registration category / tier with a name.', 'error');
          return;
        }
        bodyPayload.seatMap = { enabled: false, stageLabel: '', layoutType: 'custom', sections: [], bookedSeats: [] };
        bodyPayload.ticketTiers = cleanTiers;
      }

      if (editingEventId) {
        await apiRequest(`/events/${editingEventId}`, {
          method: 'PUT',
          body: bodyPayload
        });
        toast(
          newEvent.status === 'published'
            ? 'Event published and locked.'
            : newEvent.status === 'scheduled'
            ? 'Scheduled event updated.'
            : 'Draft event updated.',
          'success'
        );
      } else {
        await apiRequest('/events', {
          method: 'POST',
          body: bodyPayload
        });
        toast(
          newEvent.status === 'published'
            ? 'Event created and published!'
            : newEvent.status === 'scheduled'
            ? 'Event scheduled for automatic publication!'
            : 'Draft event saved!',
          'success'
        );
      }
      setCreateOpen(false);
      setEditingEventId(null);
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
      if (String(err.message || '').includes('already been published')) {
        setCreateOpen(false);
        setEditingEventId(null);
        loadAll();
      }
    } finally {
      setSavingEvent(false);
    }
  };

  const handleCheckIn = async (codeOverride) => {
    const code = (codeOverride || checkInCode).trim();
    if (!code) return;
    if (!selectedEventId) {
      toast('Select an event hosted by your organisation before scanning or admitting passes.', 'error');
      return;
    }
    try {
      const res = await apiRequest('/tickets/check-in', {
        method: 'POST',
        body: { codeOrPayload: code, eventId: selectedEventId }
      });
      toast(res.message, res.alreadyCheckedIn ? 'info' : 'success');
      if (!codeOverride) setCheckInCode('');
      loadAttendees(selectedEventId);
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleBroadcast = async (e) => {
    e.preventDefault();
    try {
      const res = await apiRequest(`/events/${announceForm.eventId}/announce`, {
        method: 'POST',
        body: { title: announceForm.title, message: announceForm.message }
      });
      toast(`Broadcast sent to ${res.notifiedAttendees} ticket holders!`, 'success');
      setAnnounceOpen(false);
      setAnnounceForm((f) => ({ ...f, title: '', message: '' }));
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleAssignVendor = async (e) => {
    e.preventDefault();
    try {
      await apiRequest('/vendors/tasks', { method: 'POST', body: vendorForm });
      toast('Vendor stall contract & invoice created!', 'success');
      setVendorForm((f) => ({ ...f, deliverableTitle: '' }));
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleCreateRfp = async (e) => {
    e.preventDefault();
    if (submittingRfp) return;
    const resolvedCategory =
      rfpForm.shopCategory === '__custom__'
        ? String(rfpForm.customShopCategory || '').trim()
        : String(rfpForm.shopCategory || '').trim();
    if (!resolvedCategory) {
      toast('Please enter a custom tender category name.', 'error');
      return;
    }
    const cleanTitle = rfpForm.deliverableTitle.trim().toLowerCase();
    const duplicateTender = rfps.find(
      (r) =>
        String(r.event?._id || r.event) === String(rfpForm.eventId) &&
        String(r.shopCategory || '').trim().toLowerCase() === resolvedCategory.toLowerCase() &&
        String(r.deliverableTitle || '').trim().toLowerCase() === cleanTitle
    );
    if (duplicateTender) {
      toast(`Tender "${duplicateTender.deliverableTitle}" (${duplicateTender.boothCode}) is already posted for this event.`, 'info');
      return;
    }
    const openAt = rfpForm.proposalOpensAt ? new Date(rfpForm.proposalOpensAt) : new Date();
    const closeAt = rfpForm.proposalDeadline ? new Date(rfpForm.proposalDeadline) : null;
    if (!closeAt || Number.isNaN(openAt.getTime()) || Number.isNaN(closeAt.getTime())) {
      toast('Please set valid proposal window start and closing dates/times.', 'error');
      return;
    }
    if (closeAt <= openAt) {
      toast('Proposal window closing time must be strictly after the opening time.', 'error');
      return;
    }
    if (closeAt.getTime() <= Date.now()) {
      toast('Proposal window closing time must be in the future.', 'error');
      return;
    }
    setSubmittingRfp(true);
    try {
      const { customShopCategory: _ignoredCustom, ...restRfp } = rfpForm;
      await apiRequest('/vendors/rfps', {
        method: 'POST',
        body: {
          ...restRfp,
          shopCategory: resolvedCategory,
          proposalOpensAt: openAt.toISOString(),
          proposalDeadline: closeAt.toISOString()
        }
      });
      toast('Open Vendor RFP published with dedicated proposal time window!', 'success');
      setRfpForm((f) => ({
        ...f,
        deliverableTitle: '',
        customShopCategory: '',
        deliverableNotes: '',
        proposalOpensAt: defaultProposalOpenStr,
        proposalDeadline: defaultProposalCloseStr
      }));
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSubmittingRfp(false);
    }
  };

  const handleUpdateRfpWindow = async (rfp) => {
    const draft = rfpWindowDrafts[rfp._id] || {};
    const openVal = draft.opensAt ?? toDateTimeLocalValue(rfp.proposalOpensAt);
    const closeVal = draft.deadline ?? toDateTimeLocalValue(rfp.proposalDeadline);
    const openAt = openVal ? new Date(openVal) : new Date();
    const closeAt = closeVal ? new Date(closeVal) : null;
    if (!closeAt || Number.isNaN(openAt.getTime()) || Number.isNaN(closeAt.getTime())) {
      toast('Enter valid opening and closing date/times.', 'error');
      return;
    }
    if (closeAt <= openAt || closeAt.getTime() <= Date.now()) {
      toast('Closing time must be in the future and strictly after opening time.', 'error');
      return;
    }
    try {
      await apiRequest(`/vendors/rfps/${rfp._id}/proposal-window`, {
        method: 'PATCH',
        body: {
          proposalOpensAt: openAt.toISOString(),
          proposalDeadline: closeAt.toISOString()
        }
      });
      toast('Dedicated proposal window updated!', 'success');
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleFundRfpEscrow = async (rfpId) => {
    try {
      const order = await apiRequest('/payments/create-order', {
        method: 'POST',
        body: {
          rfpTaskId: rfpId,
          paymentMethod: 'razorpay',
          payerName: user?.name,
          payerEmail: user?.email
        }
      });
      setPendingPlanOrder(order);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleRequestRfpRevision = async (rfpId) => {
    const feedback = (revisionDrafts[rfpId] || '').trim();
    if (!feedback) {
      toast('Enter specific revision feedback before sending.', 'error');
      return;
    }
    try {
      await apiRequest(`/vendors/rfps/${rfpId}/request-revision`, {
        method: 'POST',
        body: { feedback }
      });
      setRevisionDrafts((prev) => ({ ...prev, [rfpId]: '' }));
      toast('Revision request sent to vendor & logged on communication thread.', 'info');
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleAwardProposal = async (rfpId, proposalId) => {
    try {
      await apiRequest(`/vendors/rfps/${rfpId}/award`, {
        method: 'POST',
        body: { proposalId }
      });
      toast('Vendor proposal awarded! Ready to fund escrow.', 'success');
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleUploadExistingEventCover = async (eventId, file) => {
    try {
      const parsed = await readValidatedUploadFile(file, { allowPdf: false });
      const uploadRes = await apiRequest('/auth/upload-media', {
        method: 'POST',
        body: { folder: 'event-covers', ...parsed }
      });
      await apiRequest(`/events/${eventId}`, {
        method: 'PATCH',
        body: { coverImage: uploadRes.asset.url }
      });
      toast(
        uploadRes.asset.storageWarning || `Cover image updated (${uploadRes.asset.storageProvider === 'aws_s3' ? 'AWS S3' : 'Vault'})!`,
        uploadRes.asset.storageWarning ? 'info' : 'success'
      );
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleDispatchGuestsToVendor = async (e) => {
    e.preventDefault();
    const targetId = dispatchTaskId || [...rfps, ...vendorTasks].find((t) => String(t.event?._id || t.event) === String(selectedEventId))?._id;
    if (!targetId) {
      toast('Please create or assign a Vendor contract for this event first.', 'error');
      return;
    }
    setDispatching(true);
    try {
      const res = await apiRequest(`/vendors/tasks/${targetId}/send-attendee-manifest`, {
        method: 'POST',
        body: { arrangementNotes: dispatchNotes }
      });
      toast(`Dispatched ${res.dispatchedCount} attendee details & arrangement counts to Vendor!`, 'success');
      setDispatchNotes('');
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setDispatching(false);
    }
  };

  const exportGuestsCSV = () => {
    const headers = ['Ticket Code', 'Seat/Pass', 'Full Name', 'Phone', 'Email', 'Organization', 'Dietary', 'Kit Size', 'Age Group', 'Accessibility', 'Status'];
    const rows = eventGuests.map((g) => [
      g.ticketCode,
      g.seat,
      `"${(g.fullName || '').replace(/"/g, '""')}"`,
      g.phone,
      g.email,
      `"${(g.organizationOrRole || '').replace(/"/g, '""')}"`,
      g.dietaryPreference,
      g.kitSize,
      g.ageGroup,
      `"${(g.accessibilityNeeds || '').replace(/"/g, '""')}"`,
      g.ticketStatus
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Eventra_Attendee_Arrangements_${selectedEventId || 'event'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleReleaseRfpEscrow = async (rfpId) => {
    try {
      const res = await apiRequest(`/vendors/rfps/${rfpId}/release-escrow`, { method: 'POST' });
      toast(`Escrow released (${res.utrReference})! Cleared to vendor: ${formatINR(res.clearedAmount)}.`, 'success');
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleSettlePayout = async (taskId) => {
    try {
      const order = await apiRequest('/payments/create-order', {
        method: 'POST',
        body: {
          vendorPayoutTaskId: taskId,
          paymentMethod: 'razorpay',
          payerName: user?.name,
          payerEmail: user?.email
        }
      });
      setPendingPlanOrder(order);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleAssignStaff = async (e) => {
    e.preventDefault();
    try {
      const payload =
        staffForm.mode === 'existing'
          ? {
              eventId: staffForm.eventId,
              existingStaffId: staffForm.existingStaffId,
              staffRole: staffForm.staffRole,
              assignedGate: staffForm.assignedGate,
              shiftStart: staffForm.shiftStart,
              shiftEnd: staffForm.shiftEnd,
              counterNotes: staffForm.counterNotes,
              permissions: staffForm.permissions,
              sendEmailNow: staffForm.sendEmailNow
            }
          : {
              eventId: staffForm.eventId,
              name: staffForm.name,
              email: staffForm.email,
              phone: staffForm.phone,
              staffRole: staffForm.staffRole,
              assignedGate: staffForm.assignedGate,
              shiftStart: staffForm.shiftStart,
              shiftEnd: staffForm.shiftEnd,
              counterNotes: staffForm.counterNotes,
              permissions: staffForm.permissions,
              sendEmailNow: staffForm.sendEmailNow
            };

      const res = await apiRequest('/staff/assign', { method: 'POST', body: payload });
      if (payload.sendEmailNow && !res.emailSent) {
        toast(
          `Staff saved to roster, but invitation email failed: ${res.emailDelivery?.error || 'SMTP delivery failed'}. Use Resend Invite to retry.`,
          'error'
        );
      } else {
        toast(
          res.emailSent
            ? 'Ground staff invited & secure activation link sent via email!'
            : 'Ground staff assigned to event roster. Send invitation anytime.',
          'success'
        );
      }
      setStaffModalOpen(false);
      setStaffForm((f) => ({
        ...f,
        name: '',
        email: '',
        phone: '',
        counterNotes: '',
        permissions: [...ALL_STAFF_PERM_KEYS],
        sendEmailNow: true
      }));
      loadAll();
      loadStaffActivity();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleSendStaffCredentials = async (e) => {
    e.preventDefault();
    if (!mailStaffTarget) return;
    setMailingStaff(true);
    try {
      const res = await apiRequest(`/staff/${mailStaffTarget._id}/resend-invite`, {
        method: 'POST',
        body: { customMessage: mailStaffForm.customMessage }
      });
      setLastMailedResult({
        staffName: mailStaffTarget.staffUser?.name,
        email: res.emailDelivery?.recipient || mailStaffTarget.staffUser?.email,
        mode: res.emailDelivery?.mode,
        loginUrl: res.emailDelivery?.loginUrl || 'https://eventra-india-six.vercel.app/staff-portal/login'
      });
      toast(
        `Ground staff invitation & private portal link emailed to ${mailStaffTarget.staffUser?.email}!`,
        'success'
      );
      setMailStaffTarget(null);
      setMailStaffForm({ customMessage: '' });
      loadAll();
      loadStaffActivity();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setMailingStaff(false);
    }
  };

  const handleToggleStaffStatus = async (st) => {
    const nextStatus = ['inactive', 'revoked'].includes(st.status) ? 'active' : 'inactive';
    try {
      await apiRequest(`/staff/${st._id}`, {
        method: 'PATCH',
        body: { status: nextStatus }
      });
      toast(`Staff ${st.staffUser?.name || st.employeeCode} marked ${nextStatus}.`, 'success');
      loadAll();
      loadStaffActivity();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleRevokeStaffAccess = async (st) => {
    try {
      await apiRequest(`/staff/${st._id}/revoke`, {
        method: 'POST',
        body: { reason: 'Revoked via Organizer Dashboard' }
      });
      toast(`Access revoked for ${st.staffUser?.name || st.employeeCode} and sessions invalidated.`, 'info');
      loadAll();
      loadStaffActivity();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const openEditStaffModal = (st) => {
    setEditingStaffTarget(st);
    setEditingStaffForm({
      staffRole: st.staffRole || 'Gate Check-In Officer',
      assignedGate: st.assignedGate || 'Gate A - Main Entry',
      shiftStart: st.shiftStart || '08:00',
      shiftEnd: st.shiftEnd || '18:00',
      status: st.status || 'active',
      permissions: Array.isArray(st.permissions) && st.permissions.length ? st.permissions : [...ALL_STAFF_PERM_KEYS]
    });
  };

  const handleSaveStaffEdits = async (e) => {
    e.preventDefault();
    if (!editingStaffTarget) return;
    try {
      await apiRequest(`/staff/${editingStaffTarget._id}`, {
        method: 'PATCH',
        body: editingStaffForm
      });
      toast('Staff permissions and shift assignment updated.', 'success');
      setEditingStaffTarget(null);
      loadAll();
      loadStaffActivity();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleRemoveStaff = async (assignmentId) => {
    try {
      await apiRequest(`/staff/${assignmentId}`, { method: 'DELETE' });
      toast('Staff assignment removed from event.', 'info');
      loadAll();
      loadStaffActivity();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleSaveCoupon = async (e) => {
    e.preventDefault();
    if (!selectedEventId) {
      toast('Please select an event first.', 'error');
      return;
    }
    setSavingCoupon(true);
    try {
      await apiRequest(`/events/${selectedEventId}/promos`, {
        method: 'POST',
        body: {
          code: couponForm.code.trim().toUpperCase(),
          title: couponForm.title.trim(),
          description: couponForm.description.trim(),
          discountType: couponForm.discountType,
          discountValue: Number(couponForm.discountValue),
          minBookingAmount: Number(couponForm.minBookingAmount) || 0,
          maxDiscountAmount: Number(couponForm.maxDiscountAmount) || 0,
          maxUses: Number(couponForm.maxUses) || 100,
          perUserLimit: Number(couponForm.perUserLimit) || 1,
          startsAt: couponForm.startsAt || null,
          expiresAt: couponForm.expiresAt || null,
          active: Boolean(couponForm.active)
        }
      });
      toast(`Coupon ${couponForm.code.trim().toUpperCase()} saved exclusively for this event!`, 'success');
      setCouponForm({
        code: '',
        title: '',
        description: '',
        discountType: 'percentage',
        discountValue: 15,
        minBookingAmount: 0,
        maxDiscountAmount: 0,
        maxUses: 100,
        perUserLimit: 1,
        startsAt: '',
        expiresAt: '',
        active: true
      });
      loadEventCoupons(selectedEventId);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSavingCoupon(false);
    }
  };

  const handleToggleCouponActive = async (coupon) => {
    if (!selectedEventId) return;
    try {
      await apiRequest(`/events/${selectedEventId}/promos`, {
        method: 'POST',
        body: {
          ...coupon,
          active: !coupon.active
        }
      });
      toast(`Coupon ${coupon.code} ${!coupon.active ? 'activated' : 'deactivated'}.`, 'info');
      loadEventCoupons(selectedEventId);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleDeleteCoupon = async (code) => {
    if (!selectedEventId) return;
    try {
      await apiRequest(`/events/${selectedEventId}/promos/${encodeURIComponent(code)}`, { method: 'DELETE' });
      toast(`Coupon ${code} deleted.`, 'info');
      loadEventCoupons(selectedEventId);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleConfirmOrganizerCash = async (paymentId) => {
    setConfirmingCashId(paymentId);
    try {
      const res = await apiRequest(`/staff/cash-payments/${paymentId}/confirm`, { method: 'POST' });
      toast(`Cash payment ${res.payment?.transactionId || ''} confirmed Paid!`, 'success');
      loadCollectionsReport();
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setConfirmingCashId('');
    }
  };

  const openSeatDesigner = (ev) => {
    if (hasEventBeenPublished(ev)) {
      toast(PUBLISHED_EDIT_LOCK_MESSAGE, 'error');
      return;
    }
    setSeatDesignerEvent(ev);
    const existing = ev.seatMap?.sections || [];
    setSeatDraft({
      enabled: ev.seatMap?.enabled ?? true,
      stageLabel: ev.seatMap?.stageLabel || '',
      layoutType: ev.seatMap?.layoutType || 'custom',
      sections: existing.map((s) => ({ ...s, rowLabelsText: (s.rowLabels || []).join(', ') }))
    });
  };

  const saveSeatStructure = async (e) => {
    e.preventDefault();
    if (!seatDesignerEvent) return;
    try {
      const cleanedSections = seatDraft.sections
        .filter((s) => s.name && s.name.trim())
        .map((s) => ({
          name: s.name.trim(),
          tierName: s.name.trim(),
          color: s.color || 'cyan',
          price: Math.max(0, Number(s.price) || 0),
          seatsPerRow: Math.max(1, Math.min(40, Number(s.seatsPerRow) || 10)),
          rowLabels: (s.rowLabelsText || '').split(',').map((r) => r.trim().toUpperCase()).filter(Boolean)
        }));
      if (seatDraft.enabled && !cleanedSections.length) {
        toast('Add at least 1 custom seat section or disable reserved seating.', 'error');
        return;
      }
      await apiRequest(`/events/${seatDesignerEvent._id}`, {
        method: 'PUT',
        body: {
          seatMap: {
            enabled: seatDraft.enabled,
            stageLabel: seatDraft.stageLabel.trim(),
            layoutType: seatDraft.layoutType.trim() || 'custom',
            sections: cleanedSections,
            bookedSeats: seatDesignerEvent.seatMap?.bookedSeats || []
          }
        }
      });
      toast('Venue seat layout structure saved!', 'success');
      setSeatDesignerEvent(null);
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
      if (String(err.message || '').includes('already been published')) {
        setSeatDesignerEvent(null);
        loadAll();
      }
    }
  };

  const handleIssueBulkTickets = async (e) => {
    e.preventDefault();
    if (!bulkForm.organizerId.trim()) {
      toast('Please enter your Organizer ID to authorize bulk booking.', 'error');
      return;
    }
    if (!bulkForm.eventId) {
      toast('Select an event for bulk booking.', 'error');
      return;
    }

    const parsedDelegates = bulkRosterText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [fullName = '', email = '', phone = ''] = line.split(',').map((s) => s.trim());
        return { fullName, email, phone };
      })
      .filter((d) => d.fullName);

    setBulkIssuing(true);
    try {
      const res = await apiRequest('/tickets/bulk-book', {
        method: 'POST',
        body: {
          ...bulkForm,
          organizerId: bulkForm.organizerId.trim(),
          quantity: Math.max(Number(bulkForm.quantity) || 1, parsedDelegates.length),
          bulkDiscountPercent: Number(bulkForm.bulkDiscountPercent) || 0,
          delegates: parsedDelegates
        }
      });
      setBulkResult(res);
      toast(`Issued ${res.quantity} bulk passes under batch ${res.bulkBatchId}!`, 'success');
      setBulkRosterText('');
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBulkIssuing(false);
    }
  };

  const exportBulkBatchCSV = (batch) => {
    const rows = [
      ['Batch ID', 'Organizer ID', 'Group', 'Ticket Code', 'Pass Type', 'Guest Name', 'Email', 'Phone', 'Total Paid', 'Status']
    ];
    for (const t of batch.tickets || []) {
      const g = t.guestDetails?.[0] || {};
      rows.push([
        batch.bulkBatchId,
        batch.bookedByOrganizerId || '',
        `"${(batch.bulkOrganizationName || '').replace(/"/g, '""')}"`,
        t.ticketCode,
        `"${(t.tierName || '').replace(/"/g, '""')}"`,
        `"${(g.fullName || '').replace(/"/g, '""')}"`,
        g.email || '',
        g.phone || '',
        t.totalPaid ?? 0,
        t.status || 'confirmed'
      ]);
    }
    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bulk-passes-${batch.bulkBatchId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCreateEscalation = async (e) => {
    e.preventDefault();
    setSubmittingComplaint(true);
    try {
      const res = await apiRequest('/inquiries/organizer', {
        method: 'POST',
        body: {
          ...complaintForm,
          eventId: complaintForm.eventId || events[0]?._id || ''
        }
      });
      toast(`Escalation ${res.inquiry?.referenceId || ''} sent to Super Admin.`, 'success');
      setComplaintForm((f) => ({ ...f, message: '' }));
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSubmittingComplaint(false);
    }
  };

  const summary = analytics?.summary || {};

  const renderScopedEventControl = (
    value,
    onChange,
    eventList = events,
    {
      emptyLabel = 'No event hosted under your organisation yet',
      className = 'glass-input rounded-xl px-3.5 py-2 text-xs',
      renderOptionLabel = null
    } = {}
  ) => {
    const owned = (eventList || []).filter(
      (ev) => !user?._id || String(ev.organizer?._id || ev.organizer) === String(user._id)
    );
    if (owned.length === 0) {
      return (
        <div className="px-3.5 py-2 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-xs text-[#71717A] flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5 shrink-0" />
          <span>{emptyLabel}</span>
        </div>
      );
    }
    if (owned.length === 1) {
      const single = owned[0];
      return (
        <div className="px-3.5 py-2 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46] font-semibold flex items-center gap-2">
          <Lock className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{renderOptionLabel ? renderOptionLabel(single) : single.title}</span>
        </div>
      );
    }
    return (
      <select value={value || owned[0]._id} onChange={(e) => onChange(e.target.value)} className={className}>
        {owned.map((ev) => (
          <option key={ev._id} value={ev._id}>
            {renderOptionLabel ? renderOptionLabel(ev) : ev.title}
          </option>
        ))}
      </select>
    );
  };

  return (
    <DashboardLayout
      role={user?.role}
      title="Organizer Studio"
      subtitle={`${user?.organization || 'Event Operations'}${user?.organizerId || bulkOrganizerCode ? ` • ID: ${user?.organizerId || bulkOrganizerCode}` : ''}`}
      activeTab={tab}
      onTabChange={setTab}
      navItems={[
        { id: 'events', label: 'Events & AI Builder', icon: Sparkles, badge: events.length },
        {
          id: 'polls',
          label: 'Live Stage Polls',
          icon: BarChart3,
          badge: isEventLiveNow(events.find((e) => e._id === selectedEventId)) && polls.length ? polls.length : undefined
        },
        { id: 'guests', label: 'Attendee Logistics & Dispatch', icon: Users, badge: eventGuests.length || undefined },
        { id: 'bulk', label: 'Bulk Tickets', icon: Layers, badge: bulkBatches.length || undefined },
        { id: 'coupons', label: 'Event Coupons', icon: Tag, badge: eventCoupons.length || undefined },
        { id: 'checkin', label: 'QR Camera Scanner', icon: QrCode, badge: summary.checkedInCount || 0 },
        { id: 'staff', label: 'Ground Staff Roster', icon: Shield, badge: staffRoster.length },
        { id: 'collections', label: 'Cash & Online Collections', icon: Banknote },
        { id: 'vendors', label: 'RFPs, Escrow & Stalls', icon: Building2, badge: rfps.length + vendorTasks.length },
        { id: 'billing', label: 'Treasury & Plans', icon: Landmark },
        { id: 'analytics', label: 'Analytics & Reports', icon: TrendingUp },
        {
          id: 'complaints',
          label: 'Admin Support & Complaints',
          icon: Mail,
          badge: orgInquiries.filter((q) => q.status !== 'resolved').length || undefined
        }
      ]}
      actions={
        <>
          <NeonButton variant="glass" size="sm" onClick={() => setAnnounceOpen(true)}>
            <Megaphone className="w-4 h-4 text-[#E11D48]" /> Announce
          </NeonButton>
          <NeonButton variant="glass" size="sm" onClick={openCreateEvent}>
            <Plus className="w-4 h-4" /> Create Event
          </NeonButton>
          <NeonButton
            variant="cyan"
            size="sm"
            onClick={() => {
              setGeneratedBlueprint(null);
              setArchitectOpen(true);
            }}
          >
            <Wand2 className="w-4 h-4" /> Generate Event with AI
          </NeonButton>
        </>
      }
    >
      {/* Organisation & Venue Isolation Scope Banner */}
      <div className="p-3.5 rounded-2xl bg-[#ECFDF5]/60 border border-[#A7F3D0] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-[#065F46]">
          <Lock className="w-3.5 h-3.5 shrink-0" />
          <span className="font-semibold">
            Organisation Workspace: {user?.organization || user?.name}
          </span>
          {lockedVenue && (
            <span className="font-mono bg-white px-2 py-0.5 rounded-lg border border-[#A7F3D0]">
              Authorised Venue: {lockedVenue.name}{lockedVenue.city ? `, ${lockedVenue.city}` : ''}
            </span>
          )}
        </div>
        <span className="text-[11px] font-mono text-[#065F46]">
          Events, coupons, passes &amp; QR verification are strictly isolated to your organisation.
        </span>
      </div>

      {/* Non-blocking Admin Re-KYC Update Alert */}
      {user?.kycUpdateRequest?.requested && (
        <div className="p-4 rounded-2xl bg-[#FFFBEB] border border-[#FDE68A] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 text-[#92400E]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309]" />
            <div>
              <p className="font-bold">
                Super Admin Requested Document Update ({user.kycUpdateRequest.requestedDocs?.join(', ') || 'Compliance Doc'})
              </p>
              <p className="mt-0.5">
                {user.kycUpdateRequest.reason || 'Please upload the requested file.'} Your Organizer portal stays active while this review completes.
              </p>
            </div>
          </div>
          <Link to="/profile">
            <NeonButton size="sm" variant="amber">Upload Requested Doc &rarr;</NeonButton>
          </Link>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard icon={DollarSign} label="Gross Ticket Revenue" value={formatINR(summary.totalRevenue || 0)} subtext="Across active events" accent="emerald" />
        <StatCard icon={Ticket} label="Passes Issued" value={summary.totalTicketsSold || 0} subtext={`of ${summary.totalCapacity || 0} capacity`} accent="cyan" />
        <StatCard icon={TrendingUp} label="Avg Occupancy" value={`${summary.avgFillRate || 0}%`} subtext="Portfolio fill rate" accent="violet" />
        <StatCard icon={Users} label="Gate Check-Ins" value={summary.checkedInCount || 0} subtext="Verified QR entries" accent="amber" />
      </div>

      {/* TAB 1: EVENTS + 1-PROMPT AI EVENT BUILDER BAR */}
      {tab === 'events' && (
        <div className="space-y-6">
          {/* Prominent 1-Prompt AI Event Builder Bar */}
          <GlassCard className="p-5 border-[#A7F3D0] bg-[#ECFDF5]/40 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-[#18181B] flex items-center gap-1.5 font-display text-sm">
                <Wand2 className="w-4 h-4 text-[#065F46]" /> Generate Event with AI (1-Prompt Builder)
              </span>
              <span className="font-mono text-[11px] text-[#065F46]">
                Auto-fills title, description, venue, 3 ticket tiers, hourly schedule &amp; checklist
              </span>
            </div>
            <form onSubmit={handleOnePromptAI} className="flex flex-col sm:flex-row gap-2.5">
              <input
                value={aiOnePrompt}
                onChange={(e) => setAiOnePrompt(e.target.value)}
                placeholder='e.g. "2-day Tech & Design Summit in Mumbai for 500 attendees with Student and VIP passes"'
                className="glass-input flex-1 rounded-xl px-4 py-2.5 text-sm"
              />
              <NeonButton type="submit" variant="cyan" size="md" disabled={aiOneLoading}>
                <Sparkles className="w-4 h-4" />
                {aiOneLoading ? 'Building Blueprint...' : 'Generate Event with AI'}
              </NeonButton>
            </form>
          </GlassCard>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {events.map((ev) => {
              const cap = (ev.ticketTiers || []).reduce((s, t) => s + t.capacity, 0) || 1;
              const sold = (ev.ticketTiers || []).reduce((s, t) => s + t.sold, 0);
              const pct = Math.round((sold / cap) * 100);
              const imgSrc = ev.coverImage || '/images/events/ai-summit-bengaluru.jpg';
              const publishState = getPublishStatus(ev, nowTick);
              const isPublishedLocked = publishState === 'published' || ev.status === 'cancelled';
              const lifecycle = getEventLifecycle(ev, nowTick);
              return (
                <GlassCard key={ev._id} className="overflow-hidden flex flex-col">
                  <div className="relative h-44 overflow-hidden border-b border-[#E4E4E7]">
                    <img src={imgSrc} alt={ev.title} className="w-full h-full object-cover" />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#18181B]/80 via-[#18181B]/25 to-transparent" />
                    <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-1.5">
                        <StatusBadge color={publishState === 'published' ? 'emerald' : publishState === 'scheduled' ? 'amber' : 'slate'}>
                          {publishState === 'published'
                            ? 'Published'
                            : publishState === 'scheduled'
                            ? 'Scheduled'
                            : publishState === 'cancelled'
                            ? 'Cancelled'
                            : 'Draft'}
                        </StatusBadge>
                        {lifecycle.isLive && <StatusBadge color="rose">Live Now</StatusBadge>}
                        <StatusBadge color="violet">{ev.mode}</StatusBadge>
                        {ev.seatMap?.enabled && <StatusBadge color="amber">Seats</StatusBadge>}
                      </div>
                      <button
                        onClick={() => handleDeleteEvent(ev._id)}
                        title="Delete event"
                        className="p-2 rounded-xl bg-white/90 hover:bg-[#FFF1F2] border border-[#E4E4E7] text-[#18181B] hover:text-[#E11D48] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="absolute bottom-3 left-4 right-4">
                      <h3 className="text-lg font-bold text-white font-display line-clamp-1">{ev.title}</h3>
                      <p className="text-xs text-white/90">
                        {ev.venue?.name || 'Custom Venue'}{ev.venue?.city ? ` • ${ev.venue.city}` : ''} • {sold}/{cap} booked ({pct}%)
                      </p>
                    </div>
                  </div>

                  <div className="p-5 space-y-4 flex-1 flex flex-col justify-between">
                    <div className="space-y-2">
                      {publishState === 'scheduled' && ev.publishedAt && (
                        <div className="px-3 py-2 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-[11px] text-[#92400E] flex items-center gap-1.5 font-medium">
                          <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                          Scheduled to publish on {new Date(ev.publishedAt).toLocaleString('en-IN')}
                        </div>
                      )}
                      {publishState === 'published' && (
                        <div className="px-3 py-1.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-[11px] text-[#71717A] flex items-center gap-1.5 font-medium">
                          <Lock className="w-3.5 h-3.5 text-[#065F46] shrink-0" />
                          Published — Event details are read-only
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2">
                        {(ev.ticketTiers || []).map((t) => (
                          <span key={t._id} className="text-xs px-2.5 py-1 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-[#18181B] font-mono tabular-nums">
                            {t.name}: <strong className="text-[#065F46]">{t.price === 0 ? 'Free' : formatINR(t.price)}</strong> ({t.sold}/{t.capacity})
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E4E4E7]">
                      {!isPublishedLocked && (
                        <>
                          <NeonButton size="sm" variant="emerald" onClick={() => openEditEvent(ev)}>
                            <Edit3 className="w-3.5 h-3.5" /> Edit Event
                          </NeonButton>
                          <NeonButton size="sm" variant="cyan" onClick={() => openSeatDesigner(ev)}>
                            <Armchair className="w-3.5 h-3.5" /> Seat Layout
                          </NeonButton>
                          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-[#ECFDF5] border border-[#E4E4E7] hover:border-[#065F46] text-xs font-semibold text-[#18181B] cursor-pointer">
                            <Upload className="w-3.5 h-3.5 text-[#065F46]" /> Upload Cover
                            <input
                              type="file"
                              accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                              className="hidden"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (file) handleUploadExistingEventCover(ev._id, file);
                              }}
                            />
                          </label>
                        </>
                      )}
                      <NeonButton size="sm" variant="amber" onClick={() => handleAnalyzePricing(ev._id)}>
                        <TrendingUp className="w-3.5 h-3.5" /> Dynamic Pricing
                      </NeonButton>
                      <NeonButton
                        size="sm"
                        variant="glass"
                        onClick={() => {
                          setSelectedEventId(ev._id);
                          setTab('coupons');
                        }}
                      >
                        <Tag className="w-3.5 h-3.5 text-[#065F46]" /> Coupons
                      </NeonButton>
                      <Link to={`/events/${ev._id}`}>
                        <NeonButton size="sm" variant="glass">
                          View Page <ArrowUpRight className="w-3.5 h-3.5" />
                        </NeonButton>
                      </Link>
                    </div>
                  </div>
                </GlassCard>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: ORGANIZER LIVE CONTROL PANEL FOR REAL-TIME POLLS (SOCKET.IO) */}
      {tab === 'polls' && (() => {
        const selectedPollEvent = events.find((e) => e._id === selectedEventId);
        const pollEventLive = isEventLiveNow(selectedPollEvent);
        return (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <GlassCard className="lg:col-span-5 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-[#065F46]" /> Launch Live Poll
              </h2>
              <StatusBadge color={pollEventLive ? 'rose' : 'slate'}>
                <Radio className={`w-3 h-3 ${pollEventLive ? 'animate-pulse' : ''}`} />
                {pollEventLive ? 'Showtime Live' : 'Off-Air'}
              </StatusBadge>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-[#18181B] block mb-1">Organisation Event</label>
                {renderScopedEventControl(selectedEventId, setSelectedEventId, events, {
                  className: 'glass-input w-full rounded-xl px-3.5 py-2 text-xs',
                  renderOptionLabel: (ev) => {
                    const liveNow = isEventLiveNow(ev);
                    const tag = liveNow
                      ? 'LIVE NOW'
                      : ev.status === 'cancelled'
                      ? 'CANCELLED'
                      : ev.status === 'completed' || (ev.endDate && new Date(ev.endDate).getTime() < Date.now())
                      ? 'ENDED'
                      : 'SCHEDULED';
                    return `${ev.title} (${tag})`;
                  }
                })}
              </div>

              {!pollEventLive && (
                <div className="p-3 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-[11px] text-[#B45309]">
                  <strong>Live Showtime Only:</strong> Polls can only be launched or operated while the show is live (between{' '}
                  {selectedPollEvent?.startDate ? new Date(selectedPollEvent.startDate).toLocaleString('en-IN') : 'start'} and{' '}
                  {selectedPollEvent?.endDate ? new Date(selectedPollEvent.endDate).toLocaleString('en-IN') : 'end'}). Select a live event to operate stage polls.
                </div>
              )}

              <NeonButton
                type="button"
                variant="glass"
                size="sm"
                className="w-full"
                disabled={suggestingPoll || !pollEventLive}
                onClick={handleSuggestPollAI}
              >
                <Wand2 className="w-3.5 h-3.5 text-[#065F46]" />
                {suggestingPoll ? 'Thinking...' : 'AI Suggest Poll (Based on Event Topic)'}
              </NeonButton>

              <form onSubmit={handleLaunchPoll} className="space-y-3 pt-2 border-t border-[#E4E4E7]">
                <input
                  required
                  disabled={!pollEventLive}
                  value={pollForm.question}
                  onChange={(e) => setPollForm({ ...pollForm, question: e.target.value })}
                  placeholder="Poll question for audience..."
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm disabled:opacity-50"
                />
                <textarea
                  required
                  disabled={!pollEventLive}
                  rows={2}
                  value={pollForm.optionsText}
                  onChange={(e) => setPollForm({ ...pollForm, optionsText: e.target.value })}
                  placeholder="Comma-separated options (e.g. Option A, Option B, Option C)"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-xs disabled:opacity-50"
                />
                <NeonButton type="submit" variant="cyan" className="w-full" disabled={!pollEventLive}>
                  Publish Live Poll to Attendees
                </NeonButton>
              </form>
            </div>
          </GlassCard>

          <GlassCard className="lg:col-span-7 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#18181B] font-display">Real-Time Audience Poll Results</h2>
              <span className="text-xs font-mono text-[#71717A]">{polls.length} Polls</span>
            </div>
            {!pollEventLive ? (
              <p className="text-xs text-[#71717A] py-8 text-center">
                Live polls are hidden and locked until showtime starts for this event.
              </p>
            ) : polls.length === 0 ? (
              <p className="text-xs text-[#71717A] py-8 text-center">No polls launched for this event yet.</p>
            ) : (
              <div className="space-y-4">
                {polls.map((poll) => {
                  const isOpen = poll.isActive !== false && poll.active !== false;
                  const totalVotes = poll.options.reduce((s, o) => s + (o.votesCount || o.votes?.length || 0), 0);
                  return (
                    <div key={poll._id} className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <StatusBadge color={isOpen ? 'emerald' : 'slate'}>{isOpen ? 'Open' : 'Closed'}</StatusBadge>
                          <p className="font-bold text-[#18181B] mt-1.5">{poll.question}</p>
                        </div>
                        <NeonButton size="sm" variant={isOpen ? 'rose' : 'emerald'} onClick={() => handleTogglePoll(poll._id)}>
                          {isOpen ? 'Close Poll' : 'Re-Open'}
                        </NeonButton>
                      </div>
                      <div className="space-y-1.5">
                        {poll.options.map((opt) => {
                          const cnt = opt.votesCount || opt.votes?.length || 0;
                          const pct = totalVotes > 0 ? Math.round((cnt / totalVotes) * 100) : 0;
                          return (
                            <div key={opt._id} className="p-2.5 rounded-xl bg-white border border-[#E4E4E7] relative overflow-hidden">
                              <div className="absolute inset-y-0 left-0 bg-[#065F46]/12 transition-all duration-500" style={{ width: `${pct}%` }} />
                              <div className="relative flex justify-between text-xs">
                                <span className="font-medium text-[#18181B]">{opt.text}</span>
                                <span className="font-mono font-bold text-[#065F46]">{pct}% ({cnt})</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <p className="text-[11px] font-mono text-[#71717A]">{totalVotes} votes recorded live</p>
                    </div>
                  );
                })}
              </div>
            )}
          </GlassCard>
        </div>
        );
      })()}

      {/* TAB 2B: EVENT-BY-EVENT ATTENDEE LOGISTICS & VENDOR ARRANGEMENT DISPATCH */}
      {tab === 'guests' && (() => {
        const eventContracts = [...rfps, ...vendorTasks].filter(
          (t) => String(t.event?._id || t.event) === String(selectedEventId)
        );
        const chosenContractId =
          dispatchTaskId && eventContracts.some((c) => c._id === dispatchTaskId)
            ? dispatchTaskId
            : eventContracts[0]?._id || '';

        return (
          <div className="space-y-6">
            <GlassCard className="p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-xl font-bold text-[#18181B] font-display flex items-center gap-2">
                    <Users className="w-5 h-5 text-[#065F46]" /> Event Attendee Manifest &amp; Arrangement Briefs
                  </h2>
                  <p className="text-xs text-[#71717A] mt-0.5">
                    Review per-event delegate dietary preferences, welcome kit sizes, and accessibility needs, then send directly to assigned Vendors.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {renderScopedEventControl(selectedEventId, setSelectedEventId, events, {
                    className: 'glass-input rounded-xl px-3.5 py-2 text-xs font-semibold'
                  })}
                  <NeonButton size="sm" variant="glass" onClick={exportGuestsCSV} disabled={eventGuests.length === 0}>
                    <Download className="w-3.5 h-3.5" /> Export CSV
                  </NeonButton>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-4 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7]">
                  <p className="text-xs text-[#71717A]">Confirmed Guests</p>
                  <p className="text-2xl font-bold font-mono text-[#18181B] mt-1">{logisticsSummary?.totalGuests ?? eventGuests.length}</p>
                  <p className="text-[11px] text-[#065F46] mt-0.5">Checked In: {logisticsSummary?.checkedInGuests ?? 0}</p>
                </div>
                <div className="p-4 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7]">
                  <p className="text-xs text-[#71717A]">Catering / Dietary Totals</p>
                  <div className="flex flex-wrap gap-1.5 mt-1.5 font-mono text-[11px]">
                    {Object.entries(logisticsSummary?.dietaryCounts || {})
                      .filter(([, c]) => c > 0)
                      .map(([k, c]) => (
                        <span key={k} className="px-2 py-0.5 rounded-md bg-white border border-[#E4E4E7] text-[#18181B]">
                          {k}: <strong className="text-[#065F46]">{c}</strong>
                        </span>
                      ))}
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7]">
                  <p className="text-xs text-[#71717A]">Kit / T-Shirt Sizing</p>
                  <div className="flex flex-wrap gap-1.5 mt-1.5 font-mono text-[11px]">
                    {Object.entries(logisticsSummary?.kitSizeCounts || {})
                      .filter(([, c]) => c > 0)
                      .map(([k, c]) => (
                        <span key={k} className="px-2 py-0.5 rounded-md bg-white border border-[#E4E4E7] text-[#18181B]">
                          {k}: <strong className="text-[#065F46]">{c}</strong>
                        </span>
                      ))}
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7]">
                  <p className="text-xs text-[#71717A]">Accessibility Assistance</p>
                  <p className="text-2xl font-bold font-mono text-[#B45309] mt-1">{logisticsSummary?.accessibilityCount ?? 0}</p>
                  <p className="text-[11px] text-[#71717A] mt-0.5">Guests requiring gate/seating help</p>
                </div>
              </div>

              {/* Send Event Attendee List Directly to Vendor */}
              <form onSubmit={handleDispatchGuestsToVendor} className="p-4 rounded-2xl bg-[#ECFDF5] border border-[#A7F3D0] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-bold text-[#065F46]">Dispatch Event Attendee Roster to Assigned Vendor</p>
                  <StatusBadge color="emerald">Direct Vendor Coordination</StatusBadge>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
                  <select
                    value={chosenContractId}
                    onChange={(e) => setDispatchTaskId(e.target.value)}
                    className="glass-input md:col-span-5 rounded-xl px-3.5 py-2.5 bg-white"
                  >
                    {eventContracts.length === 0 ? (
                      <option value="">No vendor contracts assigned for this event yet</option>
                    ) : (
                      eventContracts.map((c) => (
                        <option key={c._id} value={c._id}>
                          {c.companyName} — {c.deliverableTitle} ({c.boothCode})
                        </option>
                      ))
                    )}
                  </select>
                  <input
                    value={dispatchNotes}
                    onChange={(e) => setDispatchNotes(e.target.value)}
                    placeholder="Instructions for Vendor (e.g. Arrange separate Jain meal counter & XL badge kits)..."
                    className="glass-input md:col-span-5 rounded-xl px-3.5 py-2.5 bg-white"
                  />
                  <NeonButton
                    type="submit"
                    variant="emerald"
                    className="md:col-span-2"
                    disabled={dispatching || eventContracts.length === 0}
                  >
                    {dispatching ? 'Sending...' : 'Send to Vendor'}
                  </NeonButton>
                </div>
              </form>
            </GlassCard>

            <GlassCard className="p-6 space-y-4">
              <h3 className="text-base font-bold text-[#18181B] font-display">Registered Attendee Details ({eventGuests.length})</h3>
              {eventGuests.length === 0 ? (
                <p className="text-xs text-[#71717A] py-6 text-center">No confirmed attendees registered for this event yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#E4E4E7] text-[#71717A] uppercase">
                        <th className="py-2.5 pr-4">Seat / Code</th>
                        <th className="py-2.5 pr-4">Attendee</th>
                        <th className="py-2.5 pr-4">Contact</th>
                        <th className="py-2.5 pr-4">Meal Pref</th>
                        <th className="py-2.5 pr-4">Kit Size</th>
                        <th className="py-2.5 pr-4">Accessibility</th>
                        <th className="py-2.5 pr-4">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E4E7]">
                      {eventGuests.map((g, i) => (
                        <tr key={`${g.ticketId}-${i}`} className="hover:bg-[#FAF9F6]">
                          <td className="py-3 pr-4 font-mono">
                            <span className="font-bold text-[#065F46] block">{g.seat}</span>
                            <span className="text-[10px] text-[#71717A]">{g.ticketCode}</span>
                          </td>
                          <td className="py-3 pr-4">
                            <p className="font-semibold text-[#18181B]">{g.fullName}</p>
                            <p className="text-[11px] text-[#71717A]">{g.organizationOrRole || g.ageGroup}</p>
                          </td>
                          <td className="py-3 pr-4 font-mono text-[11px]">
                            <p className="text-[#18181B]">{g.phone || '—'}</p>
                            <p className="text-[#71717A]">{g.email}</p>
                          </td>
                          <td className="py-3 pr-4">
                            <StatusBadge color="emerald">{g.dietaryPreference}</StatusBadge>
                          </td>
                          <td className="py-3 pr-4 font-mono font-bold text-[#18181B]">{g.kitSize}</td>
                          <td className="py-3 pr-4">
                            {g.accessibilityNeeds && g.accessibilityNeeds !== 'None' ? (
                              <StatusBadge color="amber">{g.accessibilityNeeds}</StatusBadge>
                            ) : (
                              <span className="text-[#71717A]">Standard</span>
                            )}
                          </td>
                          <td className="py-3 pr-4">
                            <StatusBadge color={g.ticketStatus === 'checked_in' ? 'emerald' : 'cyan'}>
                              {g.ticketStatus.replace('_', ' ')}
                            </StatusBadge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </GlassCard>
          </div>
        );
      })()}

      {/* TAB 2C: ORGANIZER-ID BULK TICKET BOOKING ENGINE */}
      {tab === 'bulk' && (() => {
        const activeBulkEvents = events.filter((ev) => getEventLifecycle(ev).canRegister);
        const bulkEvent = activeBulkEvents.find((ev) => ev._id === bulkForm.eventId) || activeBulkEvents[0];
        const bulkTier = (bulkEvent?.ticketTiers || []).find((t) => t._id === bulkForm.tierId) || bulkEvent?.ticketTiers?.[0];
        const tierRemaining = bulkTier ? Math.max(0, (bulkTier.capacity || 0) - (bulkTier.sold || 0)) : 0;
        const enteredCount = Math.max(
          1,
          Math.min(250, Number(bulkForm.quantity) || 1)
        );
        const unitPrice = bulkTier?.price || 0;
        const gross = unitPrice * enteredCount;
        const effectivePct = bulkForm.collectionMode === 'complimentary_sponsor' ? 100 : Math.min(100, Math.max(0, Number(bulkForm.bulkDiscountPercent) || 0));
        const disc = Math.round((gross * effectivePct) / 100);
        const netTotal = Math.max(0, gross - disc);
        const upiLimitExceeded = bulkForm.collectionMode === 'upi_direct' && netTotal > 100000;
        const displayOrgCode = user?.organizerId || bulkOrganizerCode;

        return (
          <div className="space-y-6">
            <GlassCard className="p-5 border-[#A7F3D0] bg-[#ECFDF5]/60 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-wider text-[#065F46]">Verified Organizer Bulk Credential</p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-lg sm:text-xl font-extrabold font-mono text-[#18181B]">
                    {displayOrgCode || 'Loading...'}
                  </span>
                  {displayOrgCode && (
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(displayOrgCode);
                        toast(`Copied Organizer ID ${displayOrgCode}`, 'success');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-[#A7F3D0] text-xs font-semibold text-[#065F46] hover:bg-[#FAF9F6] cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" /> Copy ID
                    </button>
                  )}
                </div>
                <p className="text-xs text-[#065F46]/90">
                  Book corporate blocks, sponsor delegations, or college cohorts (1–250 passes per batch) using your Organizer ID.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {displayOrgCode && bulkForm.organizerId !== displayOrgCode && (
                  <NeonButton
                    type="button"
                    size="sm"
                    variant="emerald"
                    onClick={() => setBulkForm((f) => ({ ...f, organizerId: displayOrgCode }))}
                  >
                    Fill My Organizer ID
                  </NeonButton>
                )}
                <StatusBadge color="emerald">Up to 250 Passes / Batch</StatusBadge>
              </div>
            </GlassCard>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <GlassCard className="lg:col-span-7 p-6 space-y-5">
                <div>
                  <h2 className="text-xl font-bold text-[#18181B] font-display flex items-center gap-2">
                    <Layers className="w-5 h-5 text-[#065F46]" /> Organizer Bulk Ticket Engine
                  </h2>
                  <p className="text-xs text-[#71717A] mt-0.5">
                    Authorize with your Organizer ID to issue individual QR passes or a single group master pass instantly.
                  </p>
                </div>

                <form onSubmit={handleIssueBulkTickets} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs font-semibold text-[#18181B] block mb-1">Organizer ID *</label>
                      <input
                        required
                        value={bulkForm.organizerId}
                        onChange={(e) => setBulkForm((f) => ({ ...f, organizerId: e.target.value.toUpperCase() }))}
                        placeholder="e.g. ORG-EVN101"
                        className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono uppercase"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-[#18181B] block mb-1">Organisation Event *</label>
                      {renderScopedEventControl(
                        bulkEvent?._id || '',
                        (nextId) => {
                          const chosen = activeBulkEvents.find((ev) => ev._id === nextId);
                          setBulkForm((f) => ({
                            ...f,
                            eventId: nextId,
                            tierId: chosen?.ticketTiers?.[0]?._id || ''
                          }));
                        },
                        activeBulkEvents,
                        {
                          emptyLabel: 'No open events under your organisation',
                          className: 'glass-input w-full rounded-xl px-3.5 py-2.5 text-sm'
                        }
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs font-semibold text-[#18181B] block mb-1">
                        Ticket Tier {bulkTier ? `(${tierRemaining} seats available)` : ''}
                      </label>
                      <select
                        value={bulkTier?._id || ''}
                        onChange={(e) => setBulkForm((f) => ({ ...f, tierId: e.target.value }))}
                        className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                      >
                        {(bulkEvent?.ticketTiers || []).map((t) => (
                          <option key={t._id} value={t._id}>
                            {t.name} — {t.price === 0 ? 'Free' : formatINR(t.price)} ({Math.max(0, t.capacity - t.sold)} left)
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="text-xs font-semibold text-[#18181B] block mb-1">Quantity (1–250)</label>
                      <div className="flex gap-2">
                        <input
                          type="number"
                          min={1}
                          max={250}
                          required
                          value={bulkForm.quantity}
                          onChange={(e) => setBulkForm((f) => ({ ...f, quantity: e.target.value }))}
                          className="glass-input w-24 rounded-xl px-3 py-2 text-sm font-mono font-bold"
                        />
                        <div className="flex flex-wrap gap-1.5 items-center">
                          {[10, 25, 50, 100].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setBulkForm((f) => ({ ...f, quantity: preset }))}
                              className={`px-2.5 py-1.5 rounded-lg border text-xs font-mono cursor-pointer ${
                                Number(bulkForm.quantity) === preset
                                  ? 'bg-[#065F46] border-[#065F46] text-white'
                                  : 'bg-[#FAF9F6] border-[#E4E4E7] text-[#18181B]'
                              }`}
                            >
                              {preset}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs font-semibold text-[#18181B] block mb-1">QR Pass Mode</label>
                      <select
                        value={bulkForm.issuanceMode}
                        onChange={(e) => setBulkForm((f) => ({ ...f, issuanceMode: e.target.value }))}
                        className="glass-input w-full rounded-xl px-3.5 py-2 text-sm"
                      >
                        <option value="individual_passes">Individual QR Pass per Guest ({enteredCount} QRs)</option>
                        <option value="single_group_pass">Single Consolidated Group Pass (1 QR for {enteredCount})</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-[#18181B] block mb-1">Group / Organization Name *</label>
                      <input
                        required
                        value={bulkForm.groupName}
                        onChange={(e) => setBulkForm((f) => ({ ...f, groupName: e.target.value }))}
                        placeholder="e.g. Infosys Engineering Cohort"
                        className="glass-input w-full rounded-xl px-3.5 py-2 text-sm"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="text-xs font-semibold text-[#18181B] block mb-1">Coordinator Name</label>
                      <input
                        value={bulkForm.contactName}
                        onChange={(e) => setBulkForm((f) => ({ ...f, contactName: e.target.value }))}
                        placeholder="Batch SPOC name"
                        className="glass-input w-full rounded-xl px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-[#18181B] block mb-1">Coordinator Email</label>
                      <input
                        type="email"
                        value={bulkForm.contactEmail}
                        onChange={(e) => setBulkForm((f) => ({ ...f, contactEmail: e.target.value }))}
                        placeholder="team@company.in"
                        className="glass-input w-full rounded-xl px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-[#18181B] block mb-1">Coordinator Phone</label>
                      <input
                        value={bulkForm.contactPhone}
                        onChange={(e) => setBulkForm((f) => ({ ...f, contactPhone: e.target.value }))}
                        placeholder="+91 98..."
                        className="glass-input w-full rounded-xl px-3 py-2 text-sm"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="text-xs font-semibold text-[#18181B] block mb-1">Settlement Rail</label>
                      <select
                        value={bulkForm.collectionMode}
                        onChange={(e) => setBulkForm((f) => ({ ...f, collectionMode: e.target.value }))}
                        className="glass-input w-full rounded-xl px-3 py-2 text-sm"
                      >
                        <option value="corporate_invoice">Corporate Invoice</option>
                        <option value="bank_transfer_neft">NEFT / RTGS Transfer</option>
                        <option value="upi_direct">Direct UPI (&le; ₹1,00,000)</option>
                        <option value="complimentary_sponsor">Complimentary Sponsor (₹0)</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-[#18181B] block mb-1">Bulk Discount %</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        disabled={bulkForm.collectionMode === 'complimentary_sponsor'}
                        value={bulkForm.collectionMode === 'complimentary_sponsor' ? 100 : bulkForm.bulkDiscountPercent}
                        onChange={(e) => setBulkForm((f) => ({ ...f, bulkDiscountPercent: e.target.value }))}
                        className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-[#18181B] block mb-1">UTR / PO Reference</label>
                      <input
                        value={bulkForm.utrOrReference}
                        onChange={(e) => setBulkForm((f) => ({ ...f, utrOrReference: e.target.value }))}
                        placeholder="Optional PO / UTR ID"
                        className="glass-input w-full rounded-xl px-3 py-2 text-sm font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-[#18181B] block mb-1">
                      Optional Guest Roster (One per line: Full Name, Email, Phone — remaining slots auto-fill)
                    </label>
                    <textarea
                      rows={3}
                      value={bulkRosterText}
                      onChange={(e) => setBulkRosterText(e.target.value)}
                      placeholder={'Aarav Mehta, aarav@company.in, +91 9820011223\nDiya Sharma, diya@company.in, +91 9820044556'}
                      className="glass-input w-full rounded-xl px-3.5 py-2 text-xs font-mono"
                    />
                  </div>

                  {upiLimitExceeded && (
                    <div className="p-3 rounded-xl bg-[#FFF1F2] border border-[#FECDD3] text-xs text-[#E11D48] font-medium">
                      NPCI UPI limit is ₹1,00,000 per transaction. Switch to NEFT / RTGS Transfer or Corporate Invoice for {formatINR(netTotal)}.
                    </div>
                  )}

                  <div className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-1.5 text-xs font-mono">
                    <div className="flex justify-between text-[#71717A]">
                      <span>Gross Subtotal ({enteredCount} × {formatINR(unitPrice)})</span>
                      <span>{formatINR(gross)}</span>
                    </div>
                    {disc > 0 && (
                      <div className="flex justify-between text-[#065F46]">
                        <span>Bulk Discount ({effectivePct}%)</span>
                        <span>-{formatINR(disc)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-sm font-bold text-[#18181B] pt-1.5 border-t border-[#E4E4E7]">
                      <span>Batch Payable Total (Direct Settlement)</span>
                      <span className="text-[#065F46]">{formatINR(netTotal)}</span>
                    </div>
                  </div>

                  <NeonButton
                    type="submit"
                    variant="emerald"
                    className="w-full"
                    disabled={bulkIssuing || !bulkEvent || upiLimitExceeded || enteredCount > tierRemaining}
                  >
                    <Ticket className="w-4 h-4" />
                    {enteredCount > tierRemaining
                      ? `Only ${tierRemaining} seats left in ${bulkTier?.name || 'tier'}`
                      : bulkIssuing
                      ? 'Issuing Bulk Batch...'
                      : `Issue ${enteredCount} Bulk Tickets (${formatINR(netTotal)})`}
                  </NeonButton>
                </form>

                {bulkResult && (
                  <div className="p-4 rounded-2xl bg-[#ECFDF5] border border-[#A7F3D0] flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                      {bulkResult.leadQrDataUrl && (
                        <img
                          src={bulkResult.leadQrDataUrl}
                          alt="Lead Batch QR"
                          className="w-16 h-16 rounded-xl bg-white p-1 border border-[#A7F3D0]"
                        />
                      )}
                      <div className="text-xs space-y-0.5">
                        <p className="font-bold text-[#065F46]">
                          Batch {bulkResult.bulkBatchId} Issued ({bulkResult.tickets?.length || 1} QR ticket record(s))
                        </p>
                        <p className="font-mono text-[#18181B]">
                          Organizer ID: {bulkResult.organizerId} • Lead Code: {bulkResult.tickets?.[0]?.ticketCode}
                        </p>
                        <p className="text-[#71717A]">
                          Settled: {formatINR(bulkResult.pricing?.netSubtotal || 0)}
                        </p>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      {bulkResult.tickets?.[0] && (
                        <NeonButton
                          type="button"
                          size="sm"
                          variant="glass"
                          onClick={() => downloadTicketPDF({ ...bulkResult.tickets[0], event: bulkEvent }, user)}
                        >
                          <Download className="w-3.5 h-3.5" /> Lead Pass PDF
                        </NeonButton>
                      )}
                    </div>
                  </div>
                )}
              </GlassCard>

              <GlassCard className="lg:col-span-5 p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-lg font-bold text-[#18181B] font-display">Bulk Batch Ledger</h3>
                    <p className="text-xs text-[#71717A]">Issued group allocations &amp; downloadable QR CSVs</p>
                  </div>
                  <StatusBadge color="cyan">{bulkBatches.length} Batches</StatusBadge>
                </div>

                {bulkBatches.length === 0 ? (
                  <div className="p-8 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] text-center text-xs text-[#71717A]">
                    No bulk batches booked yet. Use your Organizer ID on the left to issue your first corporate or VIP batch.
                  </div>
                ) : (
                  <div className="space-y-3 max-h-[680px] overflow-y-auto pr-1">
                    {bulkBatches.map((batch) => (
                      <div
                        key={batch.bulkBatchId}
                        className="p-4 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-bold text-[#065F46]">{batch.bulkBatchId}</span>
                              <span className="px-2 py-0.5 rounded-md bg-white border border-[#E4E4E7] font-mono text-[10px] text-[#18181B]">
                                {batch.bookedByOrganizerId}
                              </span>
                            </div>
                            <p className="font-bold text-sm text-[#18181B] mt-1">{batch.bulkOrganizationName}</p>
                            <p className="text-xs text-[#71717A]">{batch.event?.title} • {batch.tierName}</p>
                          </div>
                          <span className="font-mono font-bold text-sm text-[#065F46]">
                            {formatINR(batch.totalPaid || 0)}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E4E4E7] text-[11px]">
                          <span className="text-[#71717A] font-mono">
                            {batch.totalPasses} passes • {batch.tickets?.length || 1} QR(s) • {batch.checkedInCount} checked in
                          </span>
                          <div className="flex gap-1.5">
                            {batch.tickets?.[0] && (
                              <button
                                type="button"
                                onClick={() => downloadTicketPDF({ ...batch.tickets[0], event: batch.event }, user)}
                                className="px-2.5 py-1 rounded-lg bg-white border border-[#E4E4E7] text-[#18181B] font-semibold hover:bg-[#F4F4F5] cursor-pointer"
                              >
                                Lead PDF
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => exportBulkBatchCSV(batch)}
                              className="px-2.5 py-1 rounded-lg bg-[#065F46] text-white font-semibold hover:bg-[#047857] cursor-pointer"
                            >
                              CSV Codes
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </GlassCard>
            </div>
          </div>
        );
      })()}

      {/* TAB 3: LIVE CAMERA QR CHECK-IN DESK */}
      {tab === 'checkin' && (
        <div className="space-y-6">
          <GlassCard className="p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-[#18181B] font-display flex items-center gap-2">
                  <QrCode className="w-5 h-5 text-[#065F46]" /> Live Camera QR Verification &amp; Admission
                </h2>
                <p className="text-xs text-[#71717A] mt-0.5">
                  Use your webcam or upload a delegate QR pass to verify cryptographic signature and admit guests.
                </p>
              </div>
              {renderScopedEventControl(selectedEventId, setSelectedEventId)}
            </div>

            <CameraQRScanner
              eventId={selectedEventId}
              gateName="Organizer Main Desk"
              onCheckedIn={() => {
                loadAttendees(selectedEventId);
                loadAll();
              }}
            />
          </GlassCard>

          <GlassCard className="p-6 space-y-4">
            <h3 className="text-base font-bold text-[#18181B] font-display">Delegate Entry Manifest</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#E4E4E7] text-xs text-[#71717A] uppercase">
                    <th className="py-3 pr-4">Ticket Code</th>
                    <th className="py-3 pr-4">Attendee</th>
                    <th className="py-3 pr-4">Tier / Seats</th>
                    <th className="py-3 pr-4">Gate</th>
                    <th className="py-3 pr-4">Status</th>
                    <th className="py-3 pr-4">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E4E7]">
                  {attendees.map((t) => (
                    <tr key={t._id} className="hover:bg-[#FAF9F6]">
                      <td className="py-3 pr-4 font-mono text-xs text-[#065F46] font-semibold">{t.ticketCode}</td>
                      <td className="py-3 pr-4">
                        <p className="font-semibold text-[#18181B]">{t.attendee?.name}</p>
                        <p className="text-xs text-[#71717A]">{t.attendee?.email}</p>
                      </td>
                      <td className="py-3 pr-4 text-xs text-[#18181B]">
                        {t.tierName} (x{t.quantity})
                        {t.seats?.length > 0 && <span className="block font-mono text-[11px] text-[#065F46]">Seats: {t.seats.join(', ')}</span>}
                      </td>
                      <td className="py-3 pr-4 text-xs text-[#71717A]">{t.checkInGate || '—'}</td>
                      <td className="py-3 pr-4">
                        <StatusBadge color={t.status === 'checked_in' ? 'emerald' : t.status === 'cancelled' ? 'rose' : 'cyan'}>
                          {t.status.replace('_', ' ')}
                        </StatusBadge>
                      </td>
                      <td className="py-3 pr-4">
                        {t.status === 'confirmed' && (
                          <NeonButton size="sm" variant="emerald" onClick={() => handleCheckIn(t.ticketCode)}>Admit</NeonButton>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </GlassCard>
        </div>
      )}

      {/* TAB 4: GROUND STAFF & EMPLOYEES */}
      {tab === 'staff' && (
        <div className="space-y-6">
          <GlassCard className="p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-[#18181B] font-display flex items-center gap-2">
                  <Shield className="w-5 h-5 text-[#065F46]" /> Ground Staff &amp; Event Permission Manager
                </h2>
                <p className="text-xs text-[#71717A] mt-0.5">
                  Create ground staff accounts, assign specific events &amp; granular permissions, resend secure activation invitations, or revoke access immediately.
                </p>
              </div>
              <NeonButton variant="emerald" size="sm" onClick={() => setStaffModalOpen(true)}>
                <UserPlus className="w-4 h-4" /> Invite Ground Staff
              </NeonButton>
            </div>

            {lastMailedResult && (
              <div className="p-3.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5">
                  <p className="font-bold text-[#065F46]">
                    Secure Staff Invitation Sent to {lastMailedResult.staffName} ({lastMailedResult.email})
                  </p>
                  <p className="text-[#18181B]">
                    Dedicated Private Staff Portal:{' '}
                    <span className="font-mono text-[#065F46]">
                      {lastMailedResult.loginUrl || 'https://eventra-india-six.vercel.app/staff-portal/login'}
                    </span>{' '}
                    • Staff will set their own password using the single-use activation link.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setLastMailedResult(null)}
                  className="text-[11px] font-semibold text-[#065F46] hover:underline cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            {staffRoster.length === 0 ? (
              <p className="text-sm text-[#71717A] py-8 text-center">No ground staff assigned yet.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {staffRoster.map((st) => {
                  const isRevoked = st.status === 'revoked';
                  const isInactive = st.status === 'inactive';
                  return (
                    <div key={st._id} className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge color="emerald">{st.employeeCode}</StatusBadge>
                            <StatusBadge color={st.status === 'active' ? 'cyan' : isRevoked ? 'rose' : 'amber'}>
                              {st.status?.replace('_', ' ')}
                            </StatusBadge>
                            <StatusBadge color={st.staffUser?.staffActivated ? 'emerald' : 'amber'}>
                              {st.staffUser?.staffActivated ? 'Password Activated' : 'Pending Invite Activation'}
                            </StatusBadge>
                          </div>
                          <p className="font-bold text-[#18181B] mt-1.5">{st.staffUser?.name}</p>
                          <p className="text-xs font-mono text-[#71717A]">{st.staffUser?.email} • {st.staffUser?.phone || 'On file'}</p>
                        </div>
                        <button
                          onClick={() => handleRemoveStaff(st._id)}
                          className="p-1.5 rounded-lg bg-[#FFF1F2] text-[#E11D48] cursor-pointer"
                          title="Remove Staff From Event"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="p-3 rounded-xl bg-white border border-[#E4E4E7] text-xs space-y-1">
                        <p className="text-[#18181B] font-semibold">{st.event?.title}</p>
                        <p className="text-[#71717A]">{st.staffRole} • <span className="text-[#065F46] font-semibold">{st.assignedGate}</span></p>
                        <p className="text-[#71717A] font-mono">Shift: {st.shiftStart} – {st.shiftEnd} • Check-Ins: <strong className="text-[#065F46]">{st.checkInsProcessed}</strong></p>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {(st.permissions || ALL_STAFF_PERM_KEYS).map((perm) => (
                          <span key={perm} className="px-2 py-0.5 rounded-md bg-white border border-[#E4E4E7] text-[10px] font-medium text-[#18181B]">
                            {STAFF_PERMISSION_OPTIONS.find((o) => o.key === perm)?.label || perm}
                          </span>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <NeonButton
                          size="sm"
                          variant="glass"
                          onClick={() => openEditStaffModal(st)}
                        >
                          <Edit3 className="w-3.5 h-3.5" /> Permissions
                        </NeonButton>
                        <NeonButton
                          size="sm"
                          variant={isInactive || isRevoked ? 'emerald' : 'amber'}
                          onClick={() => handleToggleStaffStatus(st)}
                        >
                          {isInactive || isRevoked ? <ToggleRight className="w-3.5 h-3.5" /> : <ToggleLeft className="w-3.5 h-3.5" />}
                          {isInactive || isRevoked ? 'Activate' : 'Deactivate'}
                        </NeonButton>
                        {!isRevoked && (
                          <NeonButton
                            size="sm"
                            variant="crimson"
                            onClick={() => handleRevokeStaffAccess(st)}
                          >
                            <Ban className="w-3.5 h-3.5" /> Revoke Access
                          </NeonButton>
                        )}
                        <NeonButton
                          size="sm"
                          variant="emerald"
                          onClick={() => {
                            setMailStaffTarget(st);
                            setMailStaffForm({ customMessage: '' });
                          }}
                        >
                          <Mail className="w-3.5 h-3.5" /> Resend Invite
                        </NeonButton>
                      </div>

                      {st.incidents?.length > 0 && (
                        <div className="p-2.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#B45309]">
                          Latest Gate Alert: {st.incidents[0].message}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </GlassCard>

          <GlassCard className="p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#18181B] font-display flex items-center gap-2">
                <Activity className="w-4 h-4 text-[#065F46]" /> Ground Staff Activity Audit Log
              </h3>
              <span className="text-xs font-mono text-[#71717A]">{staffActivity.length} entries</span>
            </div>
            {staffActivity.length === 0 ? (
              <p className="text-xs text-[#71717A]">No staff audit events recorded yet.</p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1 text-xs">
                {staffActivity.map((log) => (
                  <div key={log._id} className="p-3 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-bold text-[#065F46] mr-2">{log.action}</span>
                      <span className="text-[#18181B]">{log.details}</span>
                    </div>
                    <span className="font-mono text-[11px] text-[#71717A]">
                      {new Date(log.createdAt).toLocaleString('en-IN')}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {/* TAB 5: REAL-WORLD VENDOR CONTRACTING, COMMUNICATION & ESCROW MILESTONES */}
      {tab === 'vendors' && (
        <div className="space-y-6">
          <div className="p-4 rounded-2xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs space-y-2">
            <p className="font-bold text-[#065F46]">
              B2B Vendor Hiring &amp; Payout Workflow (Organiser Hires &amp; Pays Vendor)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-[11px] text-[#18181B]">
              <div className="p-2.5 rounded-xl bg-white border border-[#A7F3D0]">
                <span className="font-mono font-bold text-[#065F46]">1. Post RFP or Work Order</span>
                <p className="text-[#71717A] mt-0.5">Define scope, SOW clauses &amp; budget for your event only.</p>
              </div>
              <div className="p-2.5 rounded-xl bg-white border border-[#A7F3D0]">
                <span className="font-mono font-bold text-[#065F46]">2. Award &amp; Fund Escrow</span>
                <p className="text-[#71717A] mt-0.5">Select the winning vendor quote or get acceptance on a work order.</p>
              </div>
              <div className="p-2.5 rounded-xl bg-white border border-[#A7F3D0]">
                <span className="font-mono font-bold text-[#065F46]">3. Inspect S3 Proof</span>
                <p className="text-[#71717A] mt-0.5">Vendor tracks milestones, uploads site proof &amp; requests release.</p>
              </div>
              <div className="p-2.5 rounded-xl bg-white border border-[#A7F3D0]">
                <span className="font-mono font-bold text-[#065F46]">4. Release Payment</span>
                <p className="text-[#71717A] mt-0.5">You release payment via Razorpay Escrow directly to the vendor.</p>
              </div>
            </div>
          </div>

          {/* Open RFP Posting & Escrow Pipeline */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <GlassCard className="lg:col-span-5 p-6 space-y-4">
              <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
                <FileText className="w-5 h-5 text-[#065F46]" /> Post Open Vendor Tender (RFP)
              </h2>
              <form onSubmit={handleCreateRfp} className="space-y-3">
                {renderScopedEventControl(
                  rfpForm.eventId,
                  (nextId) => setRfpForm({ ...rfpForm, eventId: nextId }),
                  events,
                  { className: 'glass-input w-full rounded-xl px-3.5 py-2.5 text-xs' }
                )}
                <select
                  value={rfpForm.shopCategory}
                  onChange={(e) => setRfpForm({ ...rfpForm, shopCategory: e.target.value })}
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-xs"
                >
                  {[
                    'Stage & Acoustic AV Production',
                    'Catering & Hospitality',
                    'Security & Crowd Control',
                    'Badge Printing & Registration',
                    'Photography & Livestream',
                    'Booth Fabrication & Signage'
                  ].map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                  <option value="__custom__">+ Custom Tender</option>
                </select>
                {rfpForm.shopCategory === '__custom__' && (
                  <input
                    required
                    value={rfpForm.customShopCategory || ''}
                    onChange={(e) => setRfpForm({ ...rfpForm, customShopCategory: e.target.value })}
                    placeholder="Enter custom tender category (e.g. Drone Light Show, VIP Fleet)..."
                    className="glass-input w-full rounded-xl px-3.5 py-2 text-xs"
                  />
                )}
                <input
                  required
                  value={rfpForm.deliverableTitle}
                  onChange={(e) => setRfpForm({ ...rfpForm, deliverableTitle: e.target.value })}
                  placeholder="RFP Title (e.g. Main Stage Line-Array Sound & LED Wall)"
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
                <input
                  type="number"
                  min="1000"
                  value={rfpForm.budgetEstimate}
                  onChange={(e) => setRfpForm({ ...rfpForm, budgetEstimate: Number(e.target.value) })}
                  placeholder="Estimated Budget ₹"
                  className="glass-input w-full rounded-xl px-3.5 py-2 text-sm font-mono"
                />
                <textarea
                  rows={2}
                  value={rfpForm.deliverableNotes}
                  onChange={(e) => setRfpForm({ ...rfpForm, deliverableNotes: e.target.value })}
                  placeholder="Technical specification, load-in window & SLA..."
                  className="glass-input w-full rounded-xl px-3.5 py-2 text-xs"
                />
                <div className="p-3 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-2">
                  <p className="text-[11px] font-bold text-[#065F46] uppercase tracking-wider">
                    Dedicated Proposal Window (Vendors Submit &amp; You Accept Only Here)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-[11px] font-semibold text-[#18181B] block mb-1">Proposal Window Opens *</label>
                      <input
                        required
                        type="datetime-local"
                        value={rfpForm.proposalOpensAt}
                        onChange={(e) => setRfpForm({ ...rfpForm, proposalOpensAt: e.target.value })}
                        className="glass-input w-full rounded-xl px-3 py-1.5 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-[#18181B] block mb-1">Proposal Window Closes *</label>
                      <input
                        required
                        type="datetime-local"
                        value={rfpForm.proposalDeadline}
                        onChange={(e) => setRfpForm({ ...rfpForm, proposalDeadline: e.target.value })}
                        className="glass-input w-full rounded-xl px-3 py-1.5 text-xs font-mono"
                      />
                    </div>
                  </div>
                </div>
                <NeonButton type="submit" variant="cyan" className="w-full" disabled={submittingRfp}>
                  {submittingRfp ? 'Publishing Open RFP...' : 'Publish Open RFP & Auto-Generate SOW'}
                </NeonButton>
              </form>
            </GlassCard>

            <GlassCard className="lg:col-span-7 p-6 space-y-3">
              <h2 className="text-lg font-bold text-[#18181B] font-display">Vendor Tenders, Escrow &amp; Sign-Off Queue</h2>
              {rfps.length === 0 ? (
                <p className="text-xs text-[#71717A] py-6 text-center">No RFPs posted yet.</p>
              ) : (
                <div className="space-y-3">
                  {rfps.map((rfp) => {
                    const win = getProposalWindowStatus(rfp, nowTick);
                    const wDraft = rfpWindowDrafts[rfp._id] || {};
                    const openInputVal = wDraft.opensAt ?? toDateTimeLocalValue(rfp.proposalOpensAt) ?? defaultProposalOpenStr;
                    const closeInputVal = wDraft.deadline ?? toDateTimeLocalValue(rfp.proposalDeadline) ?? defaultProposalCloseStr;

                    return (
                    <div key={rfp._id} className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge color={rfp.rfpStatus === 'released' ? 'emerald' : rfp.rfpStatus === 'revision_requested' ? 'rose' : rfp.rfpStatus === 'delivered' ? 'amber' : 'cyan'}>
                              {rfp.rfpStatus.replace(/_/g, ' ').toUpperCase()}
                            </StatusBadge>
                            {['open_rfp', 'bid_submitted'].includes(rfp.rfpStatus) && (
                              <StatusBadge color={win.badgeColor}>{win.badgeLabel}</StatusBadge>
                            )}
                            <span className="font-mono text-xs text-[#71717A]">{rfp.boothCode}</span>
                            <span className="text-[11px] text-[#71717A]">• {rfp.shopCategory}</span>
                          </div>
                          <p className="font-bold text-[#18181B] mt-1">{rfp.deliverableTitle}</p>
                          <p className="text-xs text-[#71717A]">
                            Vendor: <strong className="text-[#18181B]">{rfp.companyName}</strong> • {rfp.event?.title}
                          </p>
                          {(rfp.proposalOpensAt || rfp.proposalDeadline) && (
                            <p className="text-[11px] font-mono text-[#71717A] mt-0.5">
                              Proposal Window: {rfp.proposalOpensAt ? new Date(rfp.proposalOpensAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' }) : 'Now'} – {rfp.proposalDeadline ? new Date(rfp.proposalDeadline).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' }) : 'Event Start'}
                            </p>
                          )}
                        </div>
                        <div className="text-right font-mono">
                          <p className="font-bold text-[#065F46]">{formatINR(rfp.escrowAmount || rfp.sponsorshipValue)}</p>
                          {rfp.platformCutAmount > 0 && (
                            <p className="text-[10px] text-[#71717A]">Platform Fee: {formatINR(rfp.platformCutAmount)}</p>
                          )}
                        </div>
                      </div>

                      {['open_rfp', 'bid_submitted'].includes(rfp.rfpStatus) && (
                        <div className="p-3 rounded-xl bg-white border border-[#E4E4E7] space-y-2 text-xs">
                          <p className="font-semibold text-[#18181B]">Adjust Dedicated Proposal Time Window</p>
                          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-end">
                            <div className="sm:col-span-2">
                              <label className="text-[10px] text-[#71717A] block mb-0.5">Opens</label>
                              <input
                                type="datetime-local"
                                value={openInputVal}
                                onChange={(e) =>
                                  setRfpWindowDrafts((prev) => ({
                                    ...prev,
                                    [rfp._id]: { ...wDraft, opensAt: e.target.value }
                                  }))
                                }
                                className="glass-input w-full rounded-lg px-2.5 py-1 text-[11px] font-mono"
                              />
                            </div>
                            <div className="sm:col-span-2">
                              <label className="text-[10px] text-[#71717A] block mb-0.5">Closes</label>
                              <input
                                type="datetime-local"
                                value={closeInputVal}
                                onChange={(e) =>
                                  setRfpWindowDrafts((prev) => ({
                                    ...prev,
                                    [rfp._id]: { ...wDraft, deadline: e.target.value }
                                  }))
                                }
                                className="glass-input w-full rounded-lg px-2.5 py-1 text-[11px] font-mono"
                              />
                            </div>
                            <NeonButton size="sm" variant="glass" onClick={() => handleUpdateRfpWindow(rfp)}>
                              Save Window
                            </NeonButton>
                          </div>
                        </div>
                      )}

                      {(rfp.proposals || []).length > 0 && ['open_rfp', 'bid_submitted'].includes(rfp.rfpStatus) && (
                        <div className="p-3.5 rounded-xl bg-white border border-[#E4E4E7] space-y-2 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-bold text-[#18181B]">Competing Vendor Proposals ({rfp.proposals.length})</p>
                            {!win.isOpen && (
                              <span className="text-[11px] font-semibold text-[#E11D48]">{win.message}</span>
                            )}
                          </div>
                          <div className="space-y-2">
                            {rfp.proposals.map((prop) => {
                              const isSelected = String(rfp.vendor?._id || rfp.vendor) === String(prop.vendor);
                              return (
                                <div key={prop._id} className="p-2.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] flex flex-wrap items-center justify-between gap-2">
                                  <div>
                                    <p className="font-semibold text-[#18181B]">
                                      {prop.companyName} • <span className="font-mono text-[#065F46]">{formatINR(prop.bidAmount)}</span> • <span className="font-mono">{prop.proposedDays}d SLA</span>
                                    </p>
                                    {prop.proposalNotes && <p className="text-[11px] text-[#71717A]">{prop.proposalNotes}</p>}
                                  </div>
                                  <NeonButton
                                    size="sm"
                                    variant={isSelected ? 'emerald' : 'glass'}
                                    disabled={!win.isOpen}
                                    onClick={() => handleAwardProposal(rfp._id, prop._id)}
                                  >
                                    {isSelected ? 'Awarded Quote' : win.isOpen ? 'Award Contract' : 'Window Locked'}
                                  </NeonButton>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {rfp.rfpStatus === 'delivered' && (
                        <div className="p-3.5 rounded-xl bg-white border border-[#A7F3D0] space-y-2.5 text-xs">
                          <p className="font-bold text-[#065F46]">Vendor Submitted Deliverables for Your Inspection:</p>
                          <p className="text-[#18181B]">{rfp.deliveryNotes || rfp.deliverableNotes}</p>
                          {rfp.deliveryProofUrl && (
                            <a href={rfp.deliveryProofUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-[#065F46] hover:underline">
                              <Link2 className="w-3.5 h-3.5" /> {rfp.deliveryProofUrl}
                            </a>
                          )}
                          <div className="flex flex-col sm:flex-row gap-2 pt-1">
                            <input
                              value={revisionDrafts[rfp._id] || ''}
                              onChange={(e) => setRevisionDrafts((prev) => ({ ...prev, [rfp._id]: e.target.value }))}
                              placeholder="Optional change note if requesting revision..."
                              className="glass-input flex-1 rounded-xl px-3 py-1.5 text-xs"
                            />
                            <NeonButton size="sm" variant="rose" onClick={() => handleRequestRfpRevision(rfp._id)}>
                              <AlertTriangle className="w-3.5 h-3.5" /> Request Revision
                            </NeonButton>
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E4E4E7]">
                        <div className="flex flex-wrap gap-2">
                          <NeonButton size="sm" variant="glass" onClick={() => downloadSowContractPDF(rfp)}>
                            <Download className="w-3.5 h-3.5" /> SOW PDF
                          </NeonButton>
                          <NeonButton size="sm" variant="cyan" onClick={() => setActiveThreadTask(rfp)}>
                            <MessageSquare className="w-3.5 h-3.5" /> Messages ({rfp.messages?.length || 0})
                          </NeonButton>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {rfp.rfpStatus === 'bid_submitted' && (
                            <NeonButton size="sm" variant="amber" onClick={() => handleFundRfpEscrow(rfp._id)}>
                              <CreditCard className="w-3.5 h-3.5" /> Fund Contract Escrow
                            </NeonButton>
                          )}
                          {['delivered', 'escrow_funded', 'revision_requested'].includes(rfp.rfpStatus) && (
                            <NeonButton size="sm" variant="emerald" onClick={() => handleReleaseRfpEscrow(rfp._id)}>
                              Approve &amp; Release Escrow
                            </NeonButton>
                          )}
                          {rfp.rfpStatus === 'released' && (
                            <StatusBadge color="emerald">Released ({rfp.settlementReference})</StatusBadge>
                          )}
                        </div>
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </GlassCard>
          </div>

          {/* Direct Verified Vendor Work Orders */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <GlassCard className="lg:col-span-5 p-6 space-y-4">
              <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
                <Building2 className="w-5 h-5 text-[#B45309]" /> Hire Verified Vendor Directly
              </h2>
              <p className="text-xs text-[#71717A]">
                Issue a direct service work order to an approved vendor for your selected event. You review work &amp; pay the vendor upon completion (incl. 18% GST, less 10% TDS).
              </p>
              <form onSubmit={handleAssignVendor} className="space-y-3">
                {renderScopedEventControl(
                  vendorForm.eventId,
                  (nextId) => setVendorForm({ ...vendorForm, eventId: nextId }),
                  events,
                  { className: 'glass-input w-full rounded-xl px-3.5 py-2.5 text-xs' }
                )}
                <select value={vendorForm.vendorId} onChange={(e) => setVendorForm({ ...vendorForm, vendorId: e.target.value })} className="glass-input w-full rounded-xl px-3.5 py-2.5 text-xs">
                  {vendors.map((v) => (
                    <option key={v._id} value={v._id}>
                      {v.name} — {v.organization || v.email} ({v.metrics?.completedContracts || 0} completed • {v.verificationStatus === 'approved' ? 'Verified' : 'Pending'})
                    </option>
                  ))}
                </select>
                <div className="px-3.5 py-2 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs font-semibold text-[#065F46]">
                  Direct Service Work Order — Organiser Pays Vendor Upon Delivery
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <input value={vendorForm.boothCode} onChange={(e) => setVendorForm({ ...vendorForm, boothCode: e.target.value })} placeholder="Work Order Code (e.g. WORK-14)" className="glass-input rounded-xl px-3.5 py-2 text-xs font-mono" />
                  <input type="number" min="1000" value={vendorForm.stallRent} onChange={(e) => setVendorForm({ ...vendorForm, stallRent: Number(e.target.value) })} placeholder="Contract Fee ₹" className="glass-input rounded-xl px-3.5 py-2 text-xs font-mono" />
                </div>
                <input required value={vendorForm.deliverableTitle} onChange={(e) => setVendorForm({ ...vendorForm, deliverableTitle: e.target.value })} placeholder="Deliverable scope / agreement title..." className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm" />
                <NeonButton type="submit" variant="amber" className="w-full">Issue Work Order &amp; Notify Vendor</NeonButton>
              </form>
            </GlassCard>

            <GlassCard className="lg:col-span-7 p-6 space-y-3">
              <h2 className="text-lg font-bold text-[#18181B] font-display">Assigned Vendor Work Orders &amp; Payouts</h2>
              {vendorTasks.filter((t) => t.contractType !== 'rfp_escrow').length === 0 ? (
                <p className="text-xs text-[#71717A] py-6 text-center">No direct vendor work orders issued yet for your events.</p>
              ) : vendorTasks.filter((t) => t.contractType !== 'rfp_escrow').map((t) => {
                const isPayout = t.contractType === 'service_payout';
                const netAmount = t.netPayableAmount || t.sponsorshipValue;
                return (
                  <div key={t._id} className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap gap-1.5 mb-1">
                          <StatusBadge color={isPayout ? 'cyan' : 'amber'}>{isPayout ? 'Work Order (You Pay Vendor)' : 'Exhibition Lease'}</StatusBadge>
                          <StatusBadge color={t.paymentStatus === 'paid' || t.paymentStatus === 'settled' ? 'emerald' : 'rose'}>{t.paymentStatus.replace(/_/g, ' ')}</StatusBadge>
                          <StatusBadge color="slate">{t.milestoneProgress ?? (t.status === 'approved' ? 100 : 0)}% Complete</StatusBadge>
                        </div>
                        <p className="font-bold text-[#18181B] text-sm">{t.deliverableTitle}</p>
                        <p className="text-xs text-[#71717A]">{t.companyName} • {t.boothCode} • {t.event?.title}</p>
                      </div>
                      <div className="text-right font-mono">
                        <p className="font-bold text-[#18181B] text-sm">{formatINR(netAmount)}</p>
                        <p className="text-[10px] text-[#71717A]">{t.invoiceNumber}</p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E4E4E7] text-xs">
                      <div className="flex flex-wrap gap-2">
                        <NeonButton size="sm" variant="cyan" onClick={() => setActiveThreadTask(t)}>
                          <MessageSquare className="w-3.5 h-3.5" /> Message Vendor ({t.messages?.length || 0})
                        </NeonButton>
                        {t.sowClauses?.length > 0 && (
                          <NeonButton size="sm" variant="glass" onClick={() => downloadSowContractPDF(t)}>
                            <Download className="w-3.5 h-3.5" /> SOW PDF
                          </NeonButton>
                        )}
                      </div>
                      {isPayout && t.paymentStatus !== 'settled' && (
                        <NeonButton size="sm" variant="emerald" onClick={() => handleSettlePayout(t._id)}>Release Payment to Vendor</NeonButton>
                      )}
                    </div>
                  </div>
                );
              })}
            </GlassCard>
          </div>
        </div>
      )}

      {/* TAB 6: TREASURY & MEMBERSHIP PLANS */}
      {tab === 'billing' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white border border-[#E4E4E7] rounded-2xl p-4">
              <p className="text-xs text-[#71717A]">Gross Held by Admin Treasury</p>
              <p className="text-2xl font-bold text-[#18181B] font-mono mt-1">{formatINR(orgTreasury?.grossCollected || 0)}</p>
              <p className="text-[11px] text-[#71717A] mt-0.5">Online tickets + Shop receipts</p>
            </div>
            <div className="bg-[#ECFDF5] border border-[#A7F3D0] rounded-2xl p-4">
              <p className="text-xs text-[#065F46] font-semibold">Direct Counter (0% GST)</p>
              <p className="text-2xl font-bold text-[#065F46] font-mono mt-1">{formatINR(orgTreasury?.directCounterCollected || 0)}</p>
              <p className="text-[11px] text-[#065F46]/80 mt-0.5">Routed directly to your account</p>
            </div>
            <div className="bg-white border border-[#FECDD3] rounded-2xl p-4">
              <p className="text-xs text-[#71717A]">Platform Commission</p>
              <p className="text-2xl font-bold text-[#E11D48] font-mono mt-1">-{formatINR(orgTreasury?.commissionDeducted || 0)}</p>
              <p className="text-[11px] text-[#71717A] mt-0.5">{orgTreasury?.commissionRatePercent ?? 5}% ticket • {orgTreasury?.vendorCutPercent ?? 4}% vendor</p>
            </div>
            <div className="bg-white border border-[#FDE68A] rounded-2xl p-4">
              <p className="text-xs text-[#71717A]">Eligible Treasury Escrow</p>
              <p className="text-2xl font-bold text-[#B45309] font-mono mt-1">{formatINR(orgTreasury?.heldInTreasury || 0)}</p>
              <p className="text-[11px] text-[#71717A] mt-0.5">Requested: {formatINR(orgTreasury?.payoutRequestedAmount || 0)}</p>
            </div>
            <div className="bg-white border border-[#A7F3D0] rounded-2xl p-4">
              <p className="text-xs text-[#71717A]">Settled to Your Bank (UTR)</p>
              <p className="text-2xl font-bold text-[#065F46] font-mono mt-1">{formatINR(orgTreasury?.releasedPayouts || 0)}</p>
              <p className="text-[11px] text-[#71717A] mt-0.5">Plan: {user?.partnerPlan?.planName || 'Starter'}</p>
            </div>
          </div>

          <GlassCard className="p-6 flex flex-wrap items-center justify-between gap-4 border-[#A7F3D0]">
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
                <Landmark className="w-5 h-5 text-[#065F46]" /> Admin Treasury Payout Settlement
              </h2>
              <p className="text-xs text-[#71717A]">
                All ticket and booth collections settle into Eventra Admin Treasury first. Request bank payout release to <span className="font-mono text-[#065F46]">{user?.bankDetails?.bankName || 'your corporate bank'}</span>.
              </p>
            </div>
            <NeonButton
              variant="emerald"
              size="md"
              disabled={!(orgTreasury?.heldInTreasury > 0)}
              onClick={async () => {
                try {
                  const res = await apiRequest('/payments/organizer/request-payout', { method: 'POST' });
                  toast(`Withdrawal request for ${formatINR(res.requestedTotal)} sent to Super Admin!`, 'success');
                  loadAll();
                } catch (err) {
                  toast(err.message, 'error');
                }
              }}
            >
              Request Escrow Withdrawal ({formatINR(orgTreasury?.heldInTreasury || 0)})
            </NeonButton>
          </GlassCard>

          <GlassCard className="p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-[#18181B] font-display">Organizer Membership Tiers &amp; Upgrade</h2>
                <p className="text-xs text-[#71717A]">
                  Your selected package privileges apply automatically. Upgrading charges only the remaining difference over your current tier (+ 18% GST).
                </p>
              </div>
              {user?.partnerPlan?.status === 'active' && (
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge color="emerald">Active: {user.partnerPlan.planName}</StatusBadge>
                  <StatusBadge color="cyan">
                    Quota: {events.filter((e) => !['completed', 'cancelled'].includes(e.status)).length}/{orgTreasury?.activePlan?.maxEvents ?? user.partnerPlan.maxEvents ?? 3} Events • {orgTreasury?.activePlan?.maxStaffPerEvent ?? user.partnerPlan.maxStaffPerEvent ?? 4} Crew/Event
                  </StatusBadge>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {orgPlans.map((plan) => {
                const currentBasePrice =
                  user?.partnerPlan?.status === 'active'
                    ? Number(
                        user.partnerPlan.basePrice ||
                          orgPlans.find((p) => p.key === user.partnerPlan.planKey)?.price ||
                          0
                      )
                    : 0;
                const isCurrent = user?.partnerPlan?.planKey === plan.key && user?.partnerPlan?.status === 'active';
                const isDowngrade = user?.partnerPlan?.status === 'active' && !isCurrent && plan.price < currentBasePrice;
                const upgradeCredit = user?.partnerPlan?.status === 'active' && !isCurrent && !isDowngrade ? Math.min(plan.price, currentBasePrice) : 0;
                const remainingSubtotal = Math.max(0, plan.price - upgradeCredit);
                const gst = Math.round(remainingSubtotal * 0.18);
                const total = remainingSubtotal + gst;
                return (
                  <div key={plan.key} className={`p-5 rounded-2xl border space-y-4 flex flex-col justify-between ${isCurrent ? 'bg-[#ECFDF5] border-[#A7F3D0]' : 'bg-[#FAF9F6] border-[#E4E4E7]'}`}>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <h3 className="font-bold text-[#18181B] font-display">{plan.name}</h3>
                        <StatusBadge color={isCurrent ? 'emerald' : 'violet'}>{plan.commissionPercent}% cut</StatusBadge>
                      </div>
                      <div>
                        <p className="text-2xl font-bold text-[#065F46] font-mono">
                          {formatINR(plan.price)} <span className="text-xs font-normal text-[#71717A]">/ {plan.billingCycle}</span>
                        </p>
                        {upgradeCredit > 0 && (
                          <p className="text-[11px] font-mono text-[#065F46] mt-0.5">
                            Current Plan Credit: -{formatINR(upgradeCredit)} &rarr; Upgrade Remaining: {formatINR(remainingSubtotal)} + GST
                          </p>
                        )}
                      </div>
                      <ul className="space-y-1.5 text-xs text-[#71717A] pt-2">
                        {(plan.features || []).map((f) => (
                          <li key={f} className="flex items-start gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#065F46] shrink-0 mt-0.5" />
                            <span>{f}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <NeonButton
                      size="sm"
                      variant={isCurrent || isDowngrade ? 'glass' : 'cyan'}
                      disabled={isCurrent || isDowngrade}
                      onClick={async () => {
                        try {
                          const ord = await apiRequest('/payments/create-order', {
                            method: 'POST',
                            body: { planKey: plan.key, paymentMethod: 'razorpay' }
                          });
                          setPendingPlanOrder(ord);
                        } catch (err) {
                          toast(err.message, 'error');
                        }
                      }}
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      {isCurrent
                        ? 'Current Active Plan'
                        : isDowngrade
                          ? 'Included Below Current Tier'
                          : upgradeCredit > 0
                            ? `Upgrade Remaining ${formatINR(total)}`
                            : `Activate ${formatINR(total)}`}
                    </NeonButton>
                  </div>
                );
              })}
            </div>
          </GlassCard>

          {payoutHistory.length > 0 && (
            <GlassCard className="p-6 space-y-3">
              <h3 className="text-sm font-bold text-[#18181B] font-display">Treasury Settlements &amp; Plan Receipts</h3>
              <div className="space-y-2 text-xs">
                {payoutHistory.map((p) => (
                  <div key={p._id} className="p-3 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] flex items-center justify-between">
                    <div>
                      <span className="font-mono text-[#065F46] font-semibold">{p.transactionId}</span>
                      <p className="text-[#18181B]">{p.tierName}</p>
                    </div>
                    <div className="text-right font-mono">
                      <span className="font-bold text-[#065F46]">{formatINR(p.totalAmount)}</span>
                      <p className="text-[10px] text-[#71717A]">{p.paymentType.replace('_', ' ')}</p>
                    </div>
                  </div>
                ))}
              </div>
            </GlassCard>
          )}
        </div>
      )}

      {/* TAB 7: ANALYTICS & CSV / PDF EXPORTS */}
      {tab === 'analytics' && (
        <div className="space-y-6">
          <GlassCard className="p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-[#18181B] font-display">Analytics &amp; Financial Reports</h2>
              <p className="text-xs text-[#71717A]">Interactive Recharts telemetry with one-click CSV and PDF exports.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <NeonButton
                size="sm"
                variant="glass"
                onClick={() => {
                  downloadAnalyticsCSV(analytics?.perEventStats || []);
                  toast('Exported Analytics CSV report.', 'success');
                }}
              >
                <Download className="w-3.5 h-3.5" /> Export CSV
              </NeonButton>
              <NeonButton
                size="sm"
                variant="cyan"
                onClick={() => {
                  downloadAnalyticsPDF(summary, analytics?.perEventStats || []);
                  toast('Exported Analytics PDF report.', 'success');
                }}
              >
                <Download className="w-3.5 h-3.5" /> Export PDF Report
              </NeonButton>
            </div>
          </GlassCard>

          <GlassCard className="p-6 space-y-3">
            <h2 className="text-lg font-bold text-[#18181B] font-display">7-Day Ticket Sales Velocity</h2>
            <VelocityAreaChart />
          </GlassCard>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <GlassCard className="lg:col-span-8 p-6 space-y-4">
              <h2 className="text-lg font-bold text-[#18181B] font-display">Revenue by Event (Recharts)</h2>
              <RevenueBarChart data={analytics?.perEventStats || []} />
            </GlassCard>
            <GlassCard className="lg:col-span-4 p-6 flex flex-col items-center justify-center gap-6">
              <CapacityRing percent={summary.avgFillRate || 0} label="Portfolio Capacity Utilization" size={148} />
              <div className="w-full space-y-2 border-t border-[#E4E4E7] pt-4 text-xs">
                {(analytics?.revenueByCategory || []).map((c) => (
                  <div key={c.category} className="flex justify-between text-[#18181B]">
                    <span>{c.category}</span>
                    <span className="font-mono font-semibold text-[#065F46]">{formatINR(c.revenue)}</span>
                  </div>
                ))}
              </div>
            </GlassCard>
          </div>
        </div>
      )}

      {/* TAB: SUPER ADMIN SUPPORT & COMPLAINT RESOLVER */}
      {tab === 'complaints' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <GlassCard className="lg:col-span-5 p-6 space-y-4">
            <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
              <Mail className="w-5 h-5 text-[#065F46]" /> Message Super Admin / Escalate Complaint
            </h2>
            <p className="text-xs text-[#71717A]">
              Communicate directly with Eventra Super Admin regarding attendee disputes, refund escalations, KYC updates, or settlement help.
            </p>
            <form onSubmit={handleCreateEscalation} className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-[#18181B] block mb-1">Related Organisation Event</label>
                {renderScopedEventControl(
                  complaintForm.eventId,
                  (nextId) => setComplaintForm({ ...complaintForm, eventId: nextId }),
                  events,
                  { className: 'glass-input w-full rounded-xl px-3.5 py-2 text-xs' }
                )}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="font-semibold text-[#18181B] block mb-1">Topic *</label>
                  <select
                    value={complaintForm.topic}
                    onChange={(e) => setComplaintForm({ ...complaintForm, topic: e.target.value })}
                    className="glass-input w-full rounded-xl px-3 py-2 text-xs"
                  >
                    <option value="Customer Complaint / Dispute">Customer Complaint / Dispute</option>
                    <option value="Escrow & Payout Assistance">Escrow &amp; Payout Assistance</option>
                    <option value="Vendor Delivery Issue">Vendor Delivery Issue</option>
                    <option value="Event Compliance / Moderation">Event Compliance / Moderation</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-[#18181B] block mb-1">Priority</label>
                  <select
                    value={complaintForm.priority}
                    onChange={(e) => setComplaintForm({ ...complaintForm, priority: e.target.value })}
                    className="glass-input w-full rounded-xl px-3 py-2 text-xs"
                  >
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="font-semibold text-[#18181B] block mb-1">Details *</label>
                <textarea
                  required
                  minLength={10}
                  rows={4}
                  value={complaintForm.message}
                  onChange={(e) => setComplaintForm({ ...complaintForm, message: e.target.value })}
                  placeholder="Describe the issue or customer ticket reference so Super Admin can assist quickly..."
                  className="glass-input w-full rounded-xl px-3.5 py-2.5 text-xs"
                />
              </div>
              <NeonButton type="submit" variant="emerald" className="w-full" disabled={submittingComplaint}>
                <Send className="w-4 h-4" />
                {submittingComplaint ? 'Sending to Super Admin...' : 'Send to Super Admin'}
              </NeonButton>
            </form>
          </GlassCard>

          <GlassCard className="lg:col-span-7 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-[#18181B] font-display">
                Complaint &amp; Support Resolution Threads ({orgInquiries.length})
              </h2>
              <StatusBadge color="amber">
                {orgInquiries.filter((q) => q.status !== 'resolved').length} Active
              </StatusBadge>
            </div>
            {orgInquiries.length === 0 ? (
              <p className="text-xs text-[#71717A] py-8 text-center">
                No complaints assigned to your organisation or escalations opened yet.
              </p>
            ) : (
              <div className="space-y-3">
                {orgInquiries.map((inq) => (
                  <div key={inq._id} className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-[#065F46]">{inq.referenceId}</span>
                          <StatusBadge color={inq.status === 'resolved' ? 'emerald' : inq.status === 'in_progress' ? 'amber' : 'rose'}>
                            {inq.status.replace('_', ' ').toUpperCase()}
                          </StatusBadge>
                          <StatusBadge color={inq.source === 'organizer_escalation' ? 'cyan' : 'violet'}>
                            {inq.source === 'organizer_escalation' ? 'Sent by You' : 'Assigned by Super Admin'}
                          </StatusBadge>
                        </div>
                        <p className="font-bold text-[#18181B] text-sm mt-1">{inq.topic}</p>
                        <p className="text-[11px] font-mono text-[#71717A]">
                          From: {inq.name} ({inq.email}){inq.relatedEvent?.title ? ` • ${inq.relatedEvent.title}` : ''}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-[#71717A]">
                        {new Date(inq.createdAt).toLocaleString('en-IN')}
                      </span>
                    </div>
                    <p className="p-3 rounded-xl bg-white border border-[#E4E4E7] text-[#18181B] leading-relaxed">
                      {inq.message}
                    </p>
                    {inq.adminNote && (
                      <p className="text-[11px] font-semibold text-[#065F46]">
                        Resolution Note: {inq.adminNote}
                      </p>
                    )}
                    <div className="flex justify-end">
                      <NeonButton size="sm" variant="cyan" onClick={() => setActiveComplaint(inq)}>
                        <MessageSquare className="w-3.5 h-3.5" /> Open Thread With Super Admin ({inq.messages?.length || 1})
                      </NeonButton>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {/* TAB: EVENT-SPECIFIC COUPON MANAGEMENT */}
      {tab === 'coupons' && (
        <div className="space-y-6">
          <GlassCard className="p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
                <Tag className="w-5 h-5 text-[#065F46]" /> Event-Specific Coupon Management
              </h2>
              <p className="text-xs text-[#71717A]">
                Coupons created here apply strictly to the selected event only and are never shared across other events.
              </p>
            </div>
            {renderScopedEventControl(selectedEventId, setSelectedEventId, events, {
              className: 'glass-input rounded-xl px-3.5 py-2 text-xs min-w-[240px]'
            })}
          </GlassCard>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <GlassCard className="lg:col-span-5 p-6 space-y-4">
              <h3 className="text-base font-bold text-[#18181B] font-display">Create Coupon For Selected Event</h3>
              <form onSubmit={handleSaveCoupon} className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="font-semibold text-[#18181B] block mb-1">Coupon Code *</label>
                    <input
                      required
                      value={couponForm.code}
                      onChange={(e) => setCouponForm({ ...couponForm, code: e.target.value.toUpperCase() })}
                      placeholder="EVENTA20"
                      className="glass-input w-full rounded-xl px-3 py-2 font-mono uppercase"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-[#18181B] block mb-1">Discount Type</label>
                    <select
                      value={couponForm.discountType}
                      onChange={(e) => setCouponForm({ ...couponForm, discountType: e.target.value })}
                      className="glass-input w-full rounded-xl px-3 py-2"
                    >
                      <option value="percentage">Percentage (%)</option>
                      <option value="fixed">Fixed Amount (₹)</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="font-semibold text-[#18181B] block mb-1">
                      {couponForm.discountType === 'fixed' ? 'Flat Off (₹)' : 'Discount (%)'}
                    </label>
                    <input
                      type="number"
                      min="1"
                      max={couponForm.discountType === 'percentage' ? 95 : 100000}
                      required
                      value={couponForm.discountValue}
                      onChange={(e) => setCouponForm({ ...couponForm, discountValue: Number(e.target.value) })}
                      className="glass-input w-full rounded-xl px-3 py-2 font-mono"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-[#18181B] block mb-1">Min Booking (₹)</label>
                    <input
                      type="number"
                      min="0"
                      value={couponForm.minBookingAmount}
                      onChange={(e) => setCouponForm({ ...couponForm, minBookingAmount: Number(e.target.value) })}
                      className="glass-input w-full rounded-xl px-3 py-2 font-mono"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-[#18181B] block mb-1">Max Discount (₹)</label>
                    <input
                      type="number"
                      min="0"
                      value={couponForm.maxDiscountAmount}
                      onChange={(e) => setCouponForm({ ...couponForm, maxDiscountAmount: Number(e.target.value) })}
                      placeholder="0 = No cap"
                      className="glass-input w-full rounded-xl px-3 py-2 font-mono"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="font-semibold text-[#18181B] block mb-1">Total Usage Limit</label>
                    <input
                      type="number"
                      min="1"
                      value={couponForm.maxUses}
                      onChange={(e) => setCouponForm({ ...couponForm, maxUses: Number(e.target.value) })}
                      className="glass-input w-full rounded-xl px-3 py-2 font-mono"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-[#18181B] block mb-1">Per-Customer Limit</label>
                    <input
                      type="number"
                      min="1"
                      value={couponForm.perUserLimit}
                      onChange={(e) => setCouponForm({ ...couponForm, perUserLimit: Number(e.target.value) })}
                      className="glass-input w-full rounded-xl px-3 py-2 font-mono"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="font-semibold text-[#18181B] block mb-1">Start Date</label>
                    <input
                      type="datetime-local"
                      value={couponForm.startsAt}
                      onChange={(e) => setCouponForm({ ...couponForm, startsAt: e.target.value })}
                      className="glass-input w-full rounded-xl px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-[#18181B] block mb-1">Expiry Date</label>
                    <input
                      type="datetime-local"
                      value={couponForm.expiresAt}
                      onChange={(e) => setCouponForm({ ...couponForm, expiresAt: e.target.value })}
                      className="glass-input w-full rounded-xl px-3 py-2"
                    />
                  </div>
                </div>
                <input
                  value={couponForm.title}
                  onChange={(e) => setCouponForm({ ...couponForm, title: e.target.value })}
                  placeholder="Label (e.g., Early Bird Offer)"
                  className="glass-input w-full rounded-xl px-3 py-2"
                />
                <label className="flex items-center gap-2 text-xs text-[#18181B] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={couponForm.active}
                    onChange={(e) => setCouponForm({ ...couponForm, active: e.target.checked })}
                    className="w-4 h-4 accent-[#065F46]"
                  />
                  Coupon Active immediately for this event
                </label>
                <NeonButton type="submit" variant="emerald" className="w-full" disabled={savingCoupon}>
                  <Tag className="w-4 h-4" /> {savingCoupon ? 'Saving Coupon...' : 'Save Event Coupon'}
                </NeonButton>
              </form>
            </GlassCard>

            <GlassCard className="lg:col-span-7 p-6 space-y-4">
              <h3 className="text-base font-bold text-[#18181B] font-display">
                Active &amp; Scheduled Coupons ({eventCoupons.length})
              </h3>
              {couponsLoading ? (
                <div className="h-32 rounded-xl bg-[#FAF9F6] animate-pulse" />
              ) : eventCoupons.length === 0 ? (
                <p className="text-xs text-[#71717A] py-8 text-center">
                  No coupons configured for this event yet.
                </p>
              ) : (
                <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
                  {eventCoupons.map((c) => {
                    const remaining = Math.max(0, (c.maxUses || 0) - (c.usedCount || 0));
                    return (
                      <div key={c.code} className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-sm text-[#065F46]">{c.code}</span>
                            <StatusBadge color={c.active ? 'emerald' : 'slate'}>
                              {c.active ? 'Active' : 'Inactive'}
                            </StatusBadge>
                            <StatusBadge color="cyan">
                              {c.discountType === 'fixed' ? `${formatINR(c.discountValue)} OFF` : `${c.discountValue ?? c.discountPercent}% OFF`}
                            </StatusBadge>
                          </div>
                          {c.title && <p className="font-semibold text-[#18181B]">{c.title}</p>}
                          <p className="font-mono text-[#71717A]">
                            Used: {c.usedCount || 0}/{c.maxUses || 0} ({remaining} left) • Per Customer: {c.perUserLimit || 1} • Granted: {formatINR(c.totalDiscountGranted || 0)}
                          </p>
                          {(c.minBookingAmount > 0 || c.maxDiscountAmount > 0 || c.expiresAt) && (
                            <p className="font-mono text-[11px] text-[#71717A]">
                              {c.minBookingAmount > 0 ? `Min: ${formatINR(c.minBookingAmount)} ` : ''}
                              {c.maxDiscountAmount > 0 ? `• Max Cap: ${formatINR(c.maxDiscountAmount)} ` : ''}
                              {c.expiresAt ? `• Expires: ${new Date(c.expiresAt).toLocaleDateString('en-IN')}` : ''}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <NeonButton size="sm" variant={c.active ? 'amber' : 'emerald'} onClick={() => handleToggleCouponActive(c)}>
                            {c.active ? 'Deactivate' : 'Activate'}
                          </NeonButton>
                          <button
                            type="button"
                            onClick={() => handleDeleteCoupon(c.code)}
                            className="p-2 rounded-lg bg-[#FFF1F2] text-[#E11D48] cursor-pointer"
                            title="Delete Coupon"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </GlassCard>
          </div>
        </div>
      )}

      {/* TAB: CASH VS ONLINE COLLECTION REPORTING */}
      {tab === 'collections' && (
        <div className="space-y-6">
          <GlassCard className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
                  <Banknote className="w-5 h-5 text-[#065F46]" /> Cash &amp; Online Collections Report
                </h2>
                <p className="text-xs text-[#71717A]">Pending cash bookings are excluded from collected revenue until confirmed Paid.</p>
              </div>
              <NeonButton size="sm" variant="emerald" onClick={loadCollectionsReport}>
                Refresh Report
              </NeonButton>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
              {renderScopedEventControl(
                collectionFilters.eventId,
                (nextId) => setCollectionFilters({ ...collectionFilters, eventId: nextId }),
                events,
                { className: 'glass-input rounded-xl px-3 py-2' }
              )}
              <select
                value={collectionFilters.method}
                onChange={(e) => setCollectionFilters({ ...collectionFilters, method: e.target.value })}
                className="glass-input rounded-xl px-3 py-2"
              >
                <option value="all">All Methods (Cash &amp; Online)</option>
                <option value="cash">Cash Only</option>
                <option value="online">Online Only</option>
              </select>
              <select
                value={collectionFilters.status}
                onChange={(e) => setCollectionFilters({ ...collectionFilters, status: e.target.value })}
                className="glass-input rounded-xl px-3 py-2"
              >
                <option value="all">All Statuses</option>
                <option value="paid">Paid / Settled</option>
                <option value="pending">Pending Cash Only</option>
                <option value="failed">Failed / Refunded</option>
              </select>
              <input
                type="date"
                value={collectionFilters.from}
                onChange={(e) => setCollectionFilters({ ...collectionFilters, from: e.target.value })}
                className="glass-input rounded-xl px-3 py-2"
              />
              <input
                type="date"
                value={collectionFilters.to}
                onChange={(e) => setCollectionFilters({ ...collectionFilters, to: e.target.value })}
                className="glass-input rounded-xl px-3 py-2"
              />
            </div>
          </GlassCard>

          {collectionsLoading || !collectionsReport ? (
            <div className="h-44 rounded-2xl bg-white border border-[#E4E4E7] animate-pulse" />
          ) : (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard icon={DollarSign} label="Total Collected Revenue" value={formatINR(collectionsReport.summary?.totalCollectedRevenue || 0)} subtext="Paid Cash + Online" accent="emerald" />
                <StatCard icon={CreditCard} label="Online Collections" value={formatINR(collectionsReport.summary?.onlineCollected || 0)} subtext={`${collectionsReport.summary?.onlineCount || 0} payments`} accent="cyan" />
                <StatCard icon={Banknote} label="Confirmed Cash (Paid)" value={formatINR(collectionsReport.summary?.confirmedCashCollected || 0)} subtext={`${collectionsReport.summary?.confirmedCashCount || 0} receipts`} accent="violet" />
                <StatCard icon={AlertTriangle} label="Pending Cash (Uncollected)" value={formatINR(collectionsReport.summary?.pendingCashAmount || 0)} subtext="Excluded from revenue" accent="amber" />
              </div>

              {(collectionsReport.byStaff || []).length > 0 && (
                <GlassCard className="p-6 space-y-3">
                  <h3 className="text-base font-bold text-[#18181B] font-display">Staff-Wise Cash Collection Breakdown</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                    {collectionsReport.byStaff.map((s) => (
                      <div key={s.staffId} className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-1">
                        <p className="font-bold text-[#18181B]">{s.staffName}</p>
                        <p className="font-mono text-[#065F46]">Confirmed Cash: {formatINR(s.confirmedCash)} ({s.confirmedCount})</p>
                        <p className="font-mono text-[#B45309]">Pending Cash: {formatINR(s.pendingCash)} ({s.pendingCount})</p>
                      </div>
                    ))}
                  </div>
                </GlassCard>
              )}

              <GlassCard className="p-6 space-y-3">
                <h3 className="text-base font-bold text-[#18181B] font-display">
                  Transactions ({collectionsReport.transactions?.length || 0})
                </h3>
                {(collectionsReport.transactions || []).length === 0 ? (
                  <p className="text-xs text-[#71717A]">No payment transactions match these filters.</p>
                ) : (
                  <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1 text-xs">
                    {collectionsReport.transactions.map((p) => (
                      <div key={p._id} className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-[#065F46]">{p.transactionId}</span>
                            <StatusBadge color={p.paymentMethod === 'cash' ? 'amber' : 'cyan'}>
                              {p.paymentMethod}
                            </StatusBadge>
                            <StatusBadge color={['paid', 'succeeded'].includes(p.paymentStatus) ? 'emerald' : p.paymentStatus === 'pending' ? 'amber' : 'rose'}>
                              {p.paymentStatus}
                            </StatusBadge>
                          </div>
                          <p className="font-semibold text-[#18181B]">{p.payerName} • {p.event?.title}</p>
                          <p className="text-[#71717A] font-mono">
                            {p.ticket?.ticketCode || p.tierName} {p.staffMember?.name ? `• Staff: ${p.staffMember.name}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-mono font-bold text-sm text-[#18181B]">{formatINR(p.totalAmount)}</span>
                          {p.paymentMethod === 'cash' && p.paymentStatus === 'pending' && (
                            <NeonButton
                              size="sm"
                              variant="emerald"
                              disabled={confirmingCashId === p._id}
                              onClick={() => handleConfirmOrganizerCash(p._id)}
                            >
                              {confirmingCashId === p._id ? 'Confirming...' : 'Confirm Cash Paid'}
                            </NeonButton>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </GlassCard>
            </>
          )}
        </div>
      )}

      {/* AI Architect Modal */}
      <AIArchitectModal
        open={architectOpen}
        onClose={() => setArchitectOpen(false)}
        onEventCreated={loadAll}
        initialPrompt={aiOnePrompt}
        initialBlueprint={generatedBlueprint}
      />

      <PaymentGatewayModal
        open={!!pendingPlanOrder}
        order={pendingPlanOrder}
        payer={{ name: user?.name, email: user?.email, contact: user?.phone }}
        onSuccess={async (verified) => {
          setPendingPlanOrder(null);
          await refreshUser();
          toast(`Razorpay settlement confirmed! Ref: ${verified.payment.transactionId}`, 'success');
          loadAll();
        }}
        onCancel={() => setPendingPlanOrder(null)}
      />

      <VendorMessageDrawer
        open={!!activeThreadTask}
        task={activeThreadTask}
        onClose={() => setActiveThreadTask(null)}
        onTaskUpdated={() => loadAll()}
      />

      {/* Dynamic Pricing Modal */}
      <Modal open={!!pricingModal} onClose={() => setPricingModal(null)} title="AI Dynamic Pricing Forecaster" subtitle={pricingModal?.eventTitle}>
        {pricingModal && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[#B45309]">{pricingModal.strategy}</span>
                <StatusBadge color="emerald">Demand Score {pricingModal.demandScore}/100</StatusBadge>
              </div>
              <p className="text-xs text-[#18181B]">{pricingModal.rationale}</p>
              <p className="text-xs text-[#065F46] font-semibold font-mono pt-1">
                Projected Revenue Delta: {pricingModal.potentialUplift >= 0 ? `+${formatINR(pricingModal.potentialUplift)}` : `-${formatINR(Math.abs(pricingModal.potentialUplift))}`}
              </p>
            </div>
            <div className="space-y-2">
              {pricingModal.tierRecommendations.map((tr) => (
                <div key={tr.tierId} className="p-3 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] flex items-center justify-between text-sm">
                  <div>
                    <p className="font-semibold text-[#18181B]">{tr.name}</p>
                    <p className="text-xs text-[#71717A]">{tr.fillPercent}% sold • {tr.remaining} left</p>
                  </div>
                  <div className="text-right font-mono">
                    <span className="text-[#71717A] line-through mr-2">{formatINR(tr.currentPrice)}</span>
                    <span className="text-[#065F46] font-bold">{formatINR(tr.suggestedPrice)}</span>
                  </div>
                </div>
              ))}
            </div>
            {(() => {
              const targetPricingEv = events.find((e) => String(e._id) === String(pricingModal.eventId));
              const pricingLocked = hasEventBeenPublished(targetPricingEv, nowTick);
              return (
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  {pricingLocked && (
                    <span className="text-[11px] font-medium text-[#B45309]">
                      {PUBLISHED_EDIT_LOCK_MESSAGE}
                    </span>
                  )}
                  <div className="flex justify-end gap-3 ml-auto">
                    <NeonButton variant="glass" onClick={() => setPricingModal(null)}>Close</NeonButton>
                    {!pricingLocked && (
                      <NeonButton variant="amber" onClick={() => handleApplyPricing(pricingModal.eventId)}>
                        <Sparkles className="w-4 h-4" /> Apply Prices Live
                      </NeonButton>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        )}
      </Modal>

      {/* Manual Create / Edit Event Modal */}
      <Modal
        open={createOpen}
        onClose={() => {
          setCreateOpen(false);
          setEditingEventId(null);
        }}
        title={editingEventId ? 'Edit Event' : 'Create New Event'}
        subtitle={editingEventId ? 'Modify draft or scheduled event details before publication lock.' : 'Save as draft, schedule future publication, or publish immediately with custom venue & seats.'}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleManualCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
            <img src={newEvent.coverImage || EVENT_IMAGE_PRESETS[0].url} alt="Cover Preview" className="w-full h-28 object-cover rounded-xl border border-[#E4E4E7]" />
            <div className="space-y-2">
              <label className="text-xs font-semibold text-[#18181B] block">Cover Image Preset</label>
              <select value={newEvent.coverImage} onChange={(e) => setNewEvent({ ...newEvent, coverImage: e.target.value })} className="glass-input w-full rounded-xl px-3 py-2 text-xs">
                {EVENT_IMAGE_PRESETS.map((p) => <option key={p.url} value={p.url}>{p.label}</option>)}
              </select>
              <input value={newEvent.coverImage} onChange={(e) => setNewEvent({ ...newEvent, coverImage: e.target.value })} placeholder="Or paste custom URL..." className="glass-input w-full rounded-xl px-3 py-1.5 text-xs" />
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#065F46] cursor-pointer hover:underline">
                <Upload className="w-3.5 h-3.5" /> Upload Cover Image (JPEG/PNG ≤ 1 MB)
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    try {
                      const parsed = await readValidatedUploadFile(file, { allowPdf: false });
                      const res = await apiRequest('/auth/upload-media', {
                        method: 'POST',
                        body: { folder: 'event-covers', ...parsed }
                      });
                      setNewEvent((prev) => ({ ...prev, coverImage: res.asset.url }));
                      toast(
                        res.asset.storageWarning || `Uploaded banner (${res.asset.storageProvider === 'aws_s3' ? 'AWS S3' : 'Vault'})!`,
                        res.asset.storageWarning ? 'info' : 'success'
                      );
                    } catch (err) {
                      toast(err.message, 'error');
                    }
                  }}
                />
              </label>
            </div>
          </div>
          <input required value={newEvent.title} onChange={(e) => setNewEvent({ ...newEvent, title: e.target.value })} placeholder="Event Title" className="glass-input w-full rounded-xl px-4 py-2.5 text-sm" />
          <input value={newEvent.tagline} onChange={(e) => setNewEvent({ ...newEvent, tagline: e.target.value })} placeholder="Subtitle / Tagline" className="glass-input w-full rounded-xl px-4 py-2.5 text-sm" />
          <textarea required rows={3} value={newEvent.description} onChange={(e) => setNewEvent({ ...newEvent, description: e.target.value })} placeholder="Event overview..." className="glass-input w-full rounded-xl px-4 py-2.5 text-sm" />
          <div className="space-y-2">
            {lockedVenue && (
              <div className="px-3 py-2 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-[11px] text-[#065F46] flex items-center gap-1.5 font-medium">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                Venue locked to your organisation&apos;s authorised venue: <strong>{lockedVenue.name}</strong> ({lockedVenue.city}).
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                value={lockedVenue ? lockedVenue.name : newEvent.venueName}
                readOnly={Boolean(lockedVenue)}
                onChange={(e) => setNewEvent({ ...newEvent, venueName: e.target.value })}
                placeholder="Custom Venue Name"
                className={`glass-input rounded-xl px-3 py-2 text-sm ${lockedVenue ? 'opacity-80 bg-[#FAF9F6] cursor-not-allowed' : ''}`}
              />
              <input
                value={lockedVenue ? lockedVenue.city : newEvent.city}
                readOnly={Boolean(lockedVenue)}
                onChange={(e) => setNewEvent({ ...newEvent, city: e.target.value })}
                placeholder="City"
                className={`glass-input rounded-xl px-3 py-2 text-sm ${lockedVenue ? 'opacity-80 bg-[#FAF9F6] cursor-not-allowed' : ''}`}
              />
              <input
                value={lockedVenue ? (lockedVenue.address || newEvent.venueAddress) : newEvent.venueAddress}
                readOnly={Boolean(lockedVenue && lockedVenue.address)}
                onChange={(e) => setNewEvent({ ...newEvent, venueAddress: e.target.value })}
                placeholder="Venue Address (Optional)"
                className={`glass-input rounded-xl px-3 py-2 text-sm ${lockedVenue && lockedVenue.address ? 'opacity-80 bg-[#FAF9F6] cursor-not-allowed' : ''}`}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-[#18181B] block mb-1">Event Start Date &amp; Time *</label>
              <input
                required
                type="datetime-local"
                value={newEvent.startDate}
                onChange={(e) => setNewEvent({ ...newEvent, startDate: e.target.value })}
                className="glass-input w-full rounded-xl px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#18181B] block mb-1">Event Closing Date &amp; Time *</label>
              <input
                required
                type="datetime-local"
                value={newEvent.endDate}
                onChange={(e) => setNewEvent({ ...newEvent, endDate: e.target.value })}
                className="glass-input w-full rounded-xl px-3 py-2 text-xs font-mono"
              />
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-[#18181B] block mb-1">Publishing Status *</label>
              <select
                value={newEvent.status}
                onChange={(e) => setNewEvent({ ...newEvent, status: e.target.value })}
                className="glass-input w-full rounded-xl px-3 py-2 text-xs font-semibold"
              >
                <option value="draft">Draft — Save private &amp; keep editing</option>
                <option value="scheduled">Scheduled — Auto-publish at set date/time</option>
                <option value="published">Publish Now — Go live &amp; lock editing</option>
              </select>
            </div>
            {newEvent.status === 'scheduled' && (
              <div>
                <label className="text-xs font-semibold text-[#18181B] block mb-1">Scheduled Publishing Date &amp; Time *</label>
                <input
                  required
                  type="datetime-local"
                  value={newEvent.publishedAt}
                  onChange={(e) => setNewEvent({ ...newEvent, publishedAt: e.target.value })}
                  className="glass-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-[#18181B] block">Event Category *</label>
              {(() => {
                const PRESETS = ['AI & Tech', 'Business & Leadership', 'Design & Creative', 'Music & Culture', 'Health & Science', 'Startup & VC'];
                const isCustomCat = !PRESETS.includes(newEvent.category);
                return (
                  <div className="space-y-1.5">
                    <select
                      value={isCustomCat ? '__custom__' : newEvent.category}
                      onChange={(e) => {
                        const val = e.target.value;
                        setNewEvent({ ...newEvent, category: val === '__custom__' ? '' : val });
                      }}
                      className="glass-input w-full rounded-xl px-3 py-2 text-sm"
                    >
                      {PRESETS.map((c) => <option key={c} value={c}>{c}</option>)}
                      <option value="__custom__">+ Custom Category...</option>
                    </select>
                    {isCustomCat && (
                      <input
                        required
                        maxLength={80}
                        value={newEvent.category}
                        onChange={(e) => setNewEvent({ ...newEvent, category: e.target.value })}
                        placeholder="Type custom category (e.g. FinTech Expo, Classical Gala)"
                        className="glass-input w-full rounded-xl px-3 py-2 text-sm"
                      />
                    )}
                  </div>
                );
              })()}
            </div>
            <div className="px-3 py-2.5 sm:mt-5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs font-semibold text-[#065F46] flex items-center gap-1.5">
              <Armchair className="w-3.5 h-3.5 shrink-0" /> In-Person Venue Event Only
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs font-semibold text-[#18181B] cursor-pointer">
            <input
              type="checkbox"
              checked={newEvent.seatEnabled}
              onChange={(e) => setNewEvent({ ...newEvent, seatEnabled: e.target.checked })}
              className="w-4 h-4 accent-[#065F46]"
            />
            Enable Custom Venue Seat Map Selection (leave unchecked for custom non-seated registration categories)
          </label>

          {newEvent.seatEnabled ? (
            <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  value={newEvent.stageLabel}
                  onChange={(e) => setNewEvent({ ...newEvent, stageLabel: e.target.value })}
                  placeholder="Custom Stage / Hall Label (e.g. Main Stage)"
                  className="glass-input rounded-xl px-3 py-2"
                />
                <input
                  value={newEvent.layoutType}
                  onChange={(e) => setNewEvent({ ...newEvent, layoutType: e.target.value })}
                  placeholder="Custom Layout Name (e.g. Open Floor, Arena, Hall)"
                  className="glass-input rounded-xl px-3 py-2"
                />
              </div>
              {newEvent.seatSections.map((sec, idx) => (
                <div key={idx} className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-center">
                  <input
                    value={sec.name}
                    onChange={(e) => {
                      const next = [...newEvent.seatSections];
                      next[idx] = { ...next[idx], name: e.target.value };
                      setNewEvent({ ...newEvent, seatSections: next });
                    }}
                    placeholder="Section Name"
                    className="glass-input rounded-xl px-2.5 py-1.5 sm:col-span-2"
                  />
                  <input
                    value={sec.rowLabelsText}
                    onChange={(e) => {
                      const next = [...newEvent.seatSections];
                      next[idx] = { ...next[idx], rowLabelsText: e.target.value };
                      setNewEvent({ ...newEvent, seatSections: next });
                    }}
                    placeholder="Rows (e.g. A, B)"
                    className="glass-input rounded-xl px-2.5 py-1.5 font-mono uppercase"
                  />
                  <input
                    type="number"
                    min={1}
                    max={40}
                    value={sec.seatsPerRow}
                    onChange={(e) => {
                      const next = [...newEvent.seatSections];
                      next[idx] = { ...next[idx], seatsPerRow: Number(e.target.value) };
                      setNewEvent({ ...newEvent, seatSections: next });
                    }}
                    placeholder="Seats/Row"
                    className="glass-input rounded-xl px-2.5 py-1.5 font-mono"
                  />
                  <input
                    type="number"
                    min={0}
                    value={sec.price}
                    onChange={(e) => {
                      const next = [...newEvent.seatSections];
                      next[idx] = { ...next[idx], price: Number(e.target.value) };
                      setNewEvent({ ...newEvent, seatSections: next });
                    }}
                    placeholder="Fee ₹"
                    className="glass-input rounded-xl px-2.5 py-1.5 font-mono"
                  />
                  <div className="flex items-center gap-1.5">
                    <select
                      value={sec.color || 'cyan'}
                      onChange={(e) => {
                        const next = [...newEvent.seatSections];
                        next[idx] = { ...next[idx], color: e.target.value };
                        setNewEvent({ ...newEvent, seatSections: next });
                      }}
                      className="glass-input flex-1 rounded-xl px-2 py-1.5 text-xs"
                    >
                      {['cyan', 'amber', 'emerald', 'violet', 'rose'].map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        const next = newEvent.seatSections.filter((_, i) => i !== idx);
                        setNewEvent({ ...newEvent, seatSections: next });
                      }}
                      className="p-1.5 rounded-lg bg-[#FFF1F2] text-[#E11D48] cursor-pointer"
                      title="Remove Section"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              <NeonButton
                type="button"
                variant="glass"
                size="sm"
                onClick={() =>
                  setNewEvent({
                    ...newEvent,
                    seatSections: [...newEvent.seatSections, { name: '', color: 'cyan', price: 0, rowLabelsText: 'A', seatsPerRow: 10 }]
                  })
                }
              >
                <Plus className="w-3.5 h-3.5" /> Add Custom Seat Section
              </NeonButton>
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[#18181B]">Custom Registration Tiers / Categories</span>
                <NeonButton
                  type="button"
                  variant="glass"
                  size="sm"
                  onClick={() =>
                    setNewEvent({
                      ...newEvent,
                      customTiers: [...newEvent.customTiers, { name: '', price: 0, capacity: 100 }]
                    })
                  }
                >
                  <Plus className="w-3.5 h-3.5" /> Add Tier
                </NeonButton>
              </div>
              {newEvent.customTiers.map((t, idx) => (
                <div key={idx} className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-center">
                  <input
                    value={t.name}
                    onChange={(e) => {
                      const next = [...newEvent.customTiers];
                      next[idx] = { ...next[idx], name: e.target.value };
                      setNewEvent({ ...newEvent, customTiers: next });
                    }}
                    placeholder="Category Name"
                    className="glass-input rounded-xl px-3 py-1.5 sm:col-span-2"
                  />
                  <input
                    type="number"
                    min={0}
                    value={t.price}
                    onChange={(e) => {
                      const next = [...newEvent.customTiers];
                      next[idx] = { ...next[idx], price: Number(e.target.value) };
                      setNewEvent({ ...newEvent, customTiers: next });
                    }}
                    placeholder="Fee ₹ (0 = Free)"
                    className="glass-input rounded-xl px-3 py-1.5 font-mono"
                  />
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      value={t.capacity}
                      onChange={(e) => {
                        const next = [...newEvent.customTiers];
                        next[idx] = { ...next[idx], capacity: Number(e.target.value) };
                        setNewEvent({ ...newEvent, customTiers: next });
                      }}
                      placeholder="Spots"
                      className="glass-input w-full rounded-xl px-3 py-1.5 font-mono"
                    />
                    {newEvent.customTiers.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const next = newEvent.customTiers.filter((_, i) => i !== idx);
                          setNewEvent({ ...newEvent, customTiers: next });
                        }}
                        className="p-1.5 rounded-lg bg-[#FFF1F2] text-[#E11D48] cursor-pointer"
                        title="Remove Tier"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <NeonButton
              variant="glass"
              onClick={() => {
                setCreateOpen(false);
                setEditingEventId(null);
              }}
            >
              Cancel
            </NeonButton>
            <NeonButton type="submit" variant="cyan" disabled={savingEvent}>
              {savingEvent
                ? 'Saving Event...'
                : editingEventId
                ? newEvent.status === 'published'
                  ? 'Save & Publish Now'
                  : 'Save Event Changes'
                : newEvent.status === 'draft'
                ? 'Save Draft'
                : newEvent.status === 'scheduled'
                ? 'Schedule Publish'
                : 'Publish Event'}
            </NeonButton>
          </div>
        </form>
      </Modal>

      {/* Broadcast Announcement Modal */}
      <Modal open={announceOpen} onClose={() => setAnnounceOpen(false)} title="Broadcast Live Announcement">
        <form onSubmit={handleBroadcast} className="space-y-4">
          {renderScopedEventControl(
            announceForm.eventId,
            (nextId) => setAnnounceForm({ ...announceForm, eventId: nextId }),
            events,
            { className: 'glass-input w-full rounded-xl px-4 py-2.5 text-sm' }
          )}
          <input required value={announceForm.title} onChange={(e) => setAnnounceForm({ ...announceForm, title: e.target.value })} placeholder="Announcement Headline" className="glass-input w-full rounded-xl px-4 py-2.5 text-sm" />
          <textarea required rows={3} value={announceForm.message} onChange={(e) => setAnnounceForm({ ...announceForm, message: e.target.value })} placeholder="Message sent via Socket.IO & notifications..." className="glass-input w-full rounded-xl px-4 py-2.5 text-sm" />
          <div className="flex justify-end gap-2">
            <NeonButton variant="glass" onClick={() => setAnnounceOpen(false)}>Cancel</NeonButton>
            <NeonButton type="submit" variant="rose"><Megaphone className="w-4 h-4" /> Send Live</NeonButton>
          </div>
        </form>
      </Modal>

      {/* Seat Structure Designer Modal */}
      <Modal open={!!seatDesignerEvent} onClose={() => setSeatDesignerEvent(null)} title="Venue Seat Layout Structure" subtitle={seatDesignerEvent?.title} maxWidth="max-w-3xl">
        <form onSubmit={saveSeatStructure} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
            <label className="flex items-center gap-2 text-sm text-[#18181B] cursor-pointer">
              <input type="checkbox" checked={seatDraft.enabled} onChange={(e) => setSeatDraft({ ...seatDraft, enabled: e.target.checked })} className="w-4 h-4 accent-[#065F46]" />
              Enable Seat Selection
            </label>
            <input value={seatDraft.stageLabel} onChange={(e) => setSeatDraft({ ...seatDraft, stageLabel: e.target.value })} placeholder="Custom Stage / Floor Label" className="glass-input rounded-xl px-3 py-2 text-xs" />
            <input value={seatDraft.layoutType} onChange={(e) => setSeatDraft({ ...seatDraft, layoutType: e.target.value })} placeholder="Custom Layout Name" className="glass-input rounded-xl px-3 py-2 text-xs" />
          </div>
          <p className="text-[11px] text-[#065F46] bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl px-3 py-2">
            Venue categories &amp; checkout pricing sync automatically from your custom Seat Section configuration.
          </p>
          <div className="space-y-3">
            {seatDraft.sections.map((sec, idx) => (
              <div key={idx} className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-center">
                <input value={sec.name} onChange={(e) => { const c = [...seatDraft.sections]; c[idx] = { ...c[idx], name: e.target.value }; setSeatDraft({ ...seatDraft, sections: c }); }} placeholder="Section Name" className="glass-input rounded-xl px-3 py-1.5 text-xs sm:col-span-2" />
                <input value={sec.rowLabelsText} onChange={(e) => { const c = [...seatDraft.sections]; c[idx] = { ...c[idx], rowLabelsText: e.target.value }; setSeatDraft({ ...seatDraft, sections: c }); }} placeholder="Rows: A, B" className="glass-input rounded-xl px-3 py-1.5 text-xs font-mono uppercase" />
                <input type="number" min={1} max={40} value={sec.seatsPerRow} onChange={(e) => { const c = [...seatDraft.sections]; c[idx] = { ...c[idx], seatsPerRow: Number(e.target.value) }; setSeatDraft({ ...seatDraft, sections: c }); }} placeholder="Cols" className="glass-input rounded-xl px-3 py-1.5 text-xs font-mono" />
                <input type="number" min={0} value={sec.price} onChange={(e) => { const c = [...seatDraft.sections]; c[idx] = { ...c[idx], price: Number(e.target.value) }; setSeatDraft({ ...seatDraft, sections: c }); }} placeholder="Price ₹" className="glass-input rounded-xl px-3 py-1.5 text-xs font-mono" />
                <div className="flex items-center gap-1.5">
                  <select value={sec.color || 'cyan'} onChange={(e) => { const c = [...seatDraft.sections]; c[idx] = { ...c[idx], color: e.target.value }; setSeatDraft({ ...seatDraft, sections: c }); }} className="glass-input flex-1 rounded-xl px-2 py-1.5 text-xs">
                    {['amber', 'cyan', 'violet', 'emerald', 'rose'].map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <button
                    type="button"
                    onClick={() => setSeatDraft({ ...seatDraft, sections: seatDraft.sections.filter((_, i) => i !== idx) })}
                    className="p-1.5 rounded-lg bg-[#FFF1F2] text-[#E11D48] cursor-pointer"
                    title="Remove Section"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="flex justify-between gap-2">
            <NeonButton type="button" variant="glass" size="sm" onClick={() => setSeatDraft({ ...seatDraft, sections: [...seatDraft.sections, { name: '', tierName: '', color: 'cyan', price: 0, rowLabelsText: 'A', seatsPerRow: 10 }] })}>
              <Plus className="w-3.5 h-3.5" /> Add Custom Section
            </NeonButton>
            <div className="flex gap-2">
              <NeonButton variant="glass" onClick={() => setSeatDesignerEvent(null)}>Cancel</NeonButton>
              <NeonButton type="submit" variant="cyan">Save Seat Layout</NeonButton>
            </div>
          </div>
        </form>
      </Modal>

      {/* Add / Assign Ground Staff Modal */}
      <Modal open={staffModalOpen} onClose={() => setStaffModalOpen(false)} title="Invite & Assign Ground Staff" subtitle="Send a passwordless activation invitation and assign event-level permissions.">
        <form onSubmit={handleAssignStaff} className="space-y-4">
          <div className="flex p-1 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7]">
            <button type="button" onClick={() => setStaffForm({ ...staffForm, mode: 'new' })} className={`flex-1 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${staffForm.mode === 'new' ? 'bg-[#065F46] text-white' : 'text-[#71717A]'}`}>
              Invite New Employee
            </button>
            <button type="button" onClick={() => setStaffForm({ ...staffForm, mode: 'existing' })} className={`flex-1 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${staffForm.mode === 'existing' ? 'bg-[#065F46] text-white' : 'text-[#71717A]'}`}>
              Assign Existing Staff
            </button>
          </div>
          {renderScopedEventControl(
            staffForm.eventId,
            (nextId) => setStaffForm({ ...staffForm, eventId: nextId }),
            events,
            { className: 'glass-input w-full rounded-xl px-4 py-2.5 text-sm' }
          )}
          {staffForm.mode === 'existing' ? (
            <select value={staffForm.existingStaffId} onChange={(e) => setStaffForm({ ...staffForm, existingStaffId: e.target.value })} className="glass-input w-full rounded-xl px-4 py-2.5 text-sm">
              {staffDirectory.map((s) => <option key={s._id} value={s._id}>{s.name} ({s.email})</option>)}
            </select>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input required value={staffForm.name} onChange={(e) => setStaffForm({ ...staffForm, name: e.target.value })} placeholder="Employee Full Name" className="glass-input rounded-xl px-3.5 py-2 text-sm" />
              <input required type="email" value={staffForm.email} onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })} placeholder="staff.name@eventra.in" className="glass-input rounded-xl px-3.5 py-2 text-sm" />
              <input value={staffForm.phone} onChange={(e) => setStaffForm({ ...staffForm, phone: e.target.value })} placeholder="Phone (+91 ...)" className="glass-input rounded-xl px-3.5 py-2 text-sm" />
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <select value={staffForm.staffRole} onChange={(e) => setStaffForm({ ...staffForm, staffRole: e.target.value })} className="glass-input rounded-xl px-3.5 py-2 text-sm">
              {['Gate Check-In Officer', 'Box Office / Manual Counter', 'VIP Concierge', 'Stage Coordinator', 'Vendor Liaison', 'Security Lead'].map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            <input required value={staffForm.assignedGate} onChange={(e) => setStaffForm({ ...staffForm, assignedGate: e.target.value })} placeholder="Assigned Gate / Counter #" className="glass-input rounded-xl px-3.5 py-2 text-sm" />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#18181B] block">Event Permissions</label>
            <div className="grid grid-cols-2 gap-2 text-xs">
              {STAFF_PERMISSION_OPTIONS.map((opt) => {
                const checked = staffForm.permissions.includes(opt.key);
                return (
                  <label key={opt.key} className="flex items-center gap-2 p-2 rounded-lg border border-[#E4E4E7] bg-[#FAF9F6] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setStaffForm((f) => ({
                          ...f,
                          permissions: checked
                            ? f.permissions.filter((p) => p !== opt.key)
                            : [...f.permissions, opt.key]
                        }))
                      }
                      className="w-3.5 h-3.5 accent-[#065F46]"
                    />
                    <span>{opt.label}</span>
                  </label>
                );
              })}
            </div>
          </div>
          <input
            value={staffForm.counterNotes}
            onChange={(e) => setStaffForm({ ...staffForm, counterNotes: e.target.value })}
            placeholder="Counter Desk Instructions / Shift Brief (included in invitation email)"
            className="glass-input w-full rounded-xl px-3.5 py-2 text-xs"
          />
          <label className="flex items-center gap-2.5 text-xs text-[#065F46] bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl px-3 py-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={staffForm.sendEmailNow}
              onChange={(e) => setStaffForm({ ...staffForm, sendEmailNow: e.target.checked })}
              className="w-4 h-4 accent-[#065F46]"
            />
            Send secure single-use activation email &amp; private Ground Staff login URL now (staff creates their own password).
          </label>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-[#71717A] block mb-1">Shift Start</label>
              <input type="time" value={staffForm.shiftStart} onChange={(e) => setStaffForm({ ...staffForm, shiftStart: e.target.value })} className="glass-input w-full rounded-xl px-3.5 py-2 text-sm" />
            </div>
            <div>
              <label className="text-xs text-[#71717A] block mb-1">Shift End</label>
              <input type="time" value={staffForm.shiftEnd} onChange={(e) => setStaffForm({ ...staffForm, shiftEnd: e.target.value })} className="glass-input w-full rounded-xl px-3.5 py-2 text-sm" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <NeonButton variant="glass" onClick={() => setStaffModalOpen(false)}>Cancel</NeonButton>
            <NeonButton type="submit" variant="emerald">Save &amp; Invite Staff</NeonButton>
          </div>
        </form>
      </Modal>

      {/* Edit Staff Permissions Modal */}
      <Modal
        open={Boolean(editingStaffTarget)}
        onClose={() => setEditingStaffTarget(null)}
        title="Manage Staff Permissions & Status"
        subtitle={editingStaffTarget ? `${editingStaffTarget.staffUser?.name} — ${editingStaffTarget.event?.title}` : ''}
      >
        {editingStaffTarget && (
          <form onSubmit={handleSaveStaffEdits} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                value={editingStaffForm.assignedGate}
                onChange={(e) => setEditingStaffForm({ ...editingStaffForm, assignedGate: e.target.value })}
                placeholder="Assigned Gate"
                className="glass-input rounded-xl px-3.5 py-2"
              />
              <select
                value={editingStaffForm.status}
                onChange={(e) => setEditingStaffForm({ ...editingStaffForm, status: e.target.value })}
                className="glass-input rounded-xl px-3.5 py-2"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="revoked">Revoked</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {STAFF_PERMISSION_OPTIONS.map((opt) => {
                const checked = editingStaffForm.permissions.includes(opt.key);
                return (
                  <label key={opt.key} className="flex items-center gap-2 p-2.5 rounded-lg border border-[#E4E4E7] bg-[#FAF9F6] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setEditingStaffForm((f) => ({
                          ...f,
                          permissions: checked
                            ? f.permissions.filter((p) => p !== opt.key)
                            : [...f.permissions, opt.key]
                        }))
                      }
                      className="w-3.5 h-3.5 accent-[#065F46]"
                    />
                    <span>{opt.label}</span>
                  </label>
                );
              })}
            </div>
            <div className="flex justify-end gap-2">
              <NeonButton variant="glass" onClick={() => setEditingStaffTarget(null)}>Cancel</NeonButton>
              <NeonButton type="submit" variant="emerald">Save Permissions</NeonButton>
            </div>
          </form>
        )}
      </Modal>

      {/* Resend Ground Staff Invitation Email Modal */}
      <Modal
        open={Boolean(mailStaffTarget)}
        onClose={() => setMailStaffTarget(null)}
        title="Resend Ground Staff Invitation"
        subtitle={mailStaffTarget ? `Email dedicated login portal & fresh activation link to ${mailStaffTarget.staffUser?.name}` : ''}
      >
        {mailStaffTarget && (
          <form onSubmit={handleSendStaffCredentials} className="space-y-4 text-xs">
            <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-sm text-[#18181B]">{mailStaffTarget.staffUser?.name}</span>
                <StatusBadge color="emerald">{mailStaffTarget.employeeCode}</StatusBadge>
              </div>
              <p className="font-mono text-[#71717A]">Recipient Email: <span className="text-[#18181B]">{mailStaffTarget.staffUser?.email}</span></p>
              <p className="text-[#71717A]">{mailStaffTarget.event?.title} • {mailStaffTarget.assignedGate}</p>
              <p className="font-mono text-[#065F46]">
                Private Login URL:{' '}
                {/^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname)
                  ? 'https://eventra-india-six.vercel.app/staff-portal/login'
                  : `${window.location.origin}/staff-portal/login`}
              </p>
            </div>

            <div className="p-3 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46]">
              No plaintext passwords are ever generated or emailed. If this staff account is pending activation, a fresh single-use 48-hour activation link is included.
            </div>

            <div>
              <label className="font-semibold text-[#18181B] block mb-1">Reporting Instructions (Optional)</label>
              <textarea
                rows={2}
                value={mailStaffForm.customMessage}
                onChange={(e) => setMailStaffForm({ ...mailStaffForm, customMessage: e.target.value })}
                placeholder="e.g., Please report at Gate 1 by 8:00 AM with your ID badge."
                className="glass-input w-full rounded-xl px-3.5 py-2 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <NeonButton variant="glass" onClick={() => setMailStaffTarget(null)}>Cancel</NeonButton>
              <NeonButton type="submit" variant="emerald" disabled={mailingStaff}>
                <Send className="w-3.5 h-3.5" /> {mailingStaff ? 'Sending Invitation...' : 'Send Staff Invitation'}
              </NeonButton>
            </div>
          </form>
        )}
      </Modal>

      <ComplaintThreadDrawer
        open={Boolean(activeComplaint)}
        inquiry={activeComplaint}
        onClose={() => setActiveComplaint(null)}
        onInquiryUpdated={(updated) => {
          setActiveComplaint(updated);
          loadAll();
        }}
      />
    </DashboardLayout>
  );
}
