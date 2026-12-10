import React, { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  Wand2, Plus, QrCode, TrendingUp, DollarSign, Ticket, Users,
  Megaphone, Trash2, ArrowUpRight, Sparkles, Building2, Armchair,
  UserPlus, Shield, Landmark, CreditCard, CheckCircle2, BarChart3,
  Download, FileText, Radio, MessageSquare, Link2, AlertTriangle, Upload, Mail, Send, KeyRound,
  Copy, Layers
} from 'lucide-react';
import { apiRequest } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useSocket } from '../context/SocketContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { GlassCard, NeonButton, StatCard, StatusBadge, Modal } from '../components/ui/GlassUI.jsx';
import { PasswordInput } from '../components/ui/PasswordInput.jsx';
import { DashboardLayout } from '../components/layout/DashboardLayout.jsx';
import { AIArchitectModal } from '../components/ai/AIArchitectModal.jsx';
import { CameraQRScanner } from '../components/events/CameraQRScanner.jsx';
import { PaymentGatewayModal } from '../components/events/PaymentGatewayModal.jsx';
import { VendorMessageDrawer } from '../components/vendors/VendorMessageDrawer.jsx';
import { RevenueBarChart, CapacityRing, VelocityAreaChart } from '../components/charts/AnalyticsCharts.jsx';
import { formatINR, EVENT_IMAGE_PRESETS, isEventLiveNow, getEventLifecycle, readValidatedUploadFile } from '../utils/format.js';
import { downloadAnalyticsCSV, downloadAnalyticsPDF, downloadSowContractPDF, downloadTicketPDF } from '../utils/pdfGenerators.js';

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
  const [announceOpen, setAnnounceOpen] = useState(false);
  const [pricingModal, setPricingModal] = useState(null);
  const [seatDesignerEvent, setSeatDesignerEvent] = useState(null);
  const [seatDraft, setSeatDraft] = useState({
    enabled: true,
    stageLabel: 'MAIN STAGE • PROSCENIUM',
    layoutType: 'theater',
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

  const [newEvent, setNewEvent] = useState({
    title: '',
    tagline: '',
    description: '',
    category: 'AI & Tech',
    mode: 'hybrid',
    venueName: 'BIEC Convention Hall',
    city: 'Bengaluru',
    startDate: defaultStartStr,
    endDate: defaultEndStr,
    tierName: 'Standard Delegate',
    tierPrice: 2499,
    tierCapacity: 250,
    seatSections: [
      { name: 'Executive VIP', color: 'amber', price: 6999, rowLabelsText: 'A, B', seatsPerRow: 10 },
      { name: 'Prime Orchestra', color: 'cyan', price: 2999, rowLabelsText: 'C, D, E', seatsPerRow: 12 },
      { name: 'Balcony Tier', color: 'violet', price: 1499, rowLabelsText: 'F, G', seatsPerRow: 12 }
    ],
    coverImage: EVENT_IMAGE_PRESETS[0].url
  });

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
    budgetEstimate: 120000,
    deliverableNotes: ''
  });

  const [activeThreadTask, setActiveThreadTask] = useState(null);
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
  const [mailStaffForm, setMailStaffForm] = useState({
    resetPassword: true,
    temporaryPassword: '',
    customMessage: ''
  });
  const [mailingStaff, setMailingStaff] = useState(false);
  const [lastMailedResult, setLastMailedResult] = useState(null);
  const [staffForm, setStaffForm] = useState({
    mode: 'new',
    eventId: '',
    existingStaffId: '',
    name: '',
    email: '',
    password: '',
    phone: '',
    staffRole: 'Gate Check-In Officer',
    assignedGate: 'Gate A - Main Entry',
    shiftStart: '08:00',
    shiftEnd: '18:00',
    counterNotes: '',
    sendEmailNow: true
  });

  const loadAll = useCallback(async () => {
    try {
      const [evRes, anRes, vdRes, vtRes, rfpRes, stRes, trRes, bulkRes] = await Promise.all([
        apiRequest('/events?organizer=me&status=all'),
        apiRequest('/events/analytics/summary'),
        apiRequest('/vendors/directory'),
        apiRequest('/vendors/tasks'),
        apiRequest('/vendors/rfps'),
        apiRequest('/staff/roster'),
        apiRequest('/payments/organizer/treasury'),
        apiRequest('/tickets/bulk-history').catch(() => ({ batches: [], organizerId: user?.organizerId || '' }))
      ]);
      const evList = evRes.events || [];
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

  useEffect(() => {
    if ((tab === 'checkin' || tab === 'guests') && selectedEventId) loadAttendees(selectedEventId);
    if (tab === 'polls' && selectedEventId) loadPolls(selectedEventId);
  }, [tab, selectedEventId, loadAttendees, loadPolls]);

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

  const handleManualCreate = async (e) => {
    e.preventDefault();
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
    if (end.getTime() <= Date.now()) {
      toast('Event closing date & time must be in the future.', 'error');
      return;
    }
    try {
      const builtSections = (newEvent.seatSections || []).map((s) => {
        const rows = String(s.rowLabelsText || 'A').split(',').map((r) => r.trim().toUpperCase()).filter(Boolean);
        return {
          name: s.name || 'Section',
          tierName: s.name || 'Section',
          color: s.color || 'cyan',
          price: Math.max(0, Number(s.price) || 0),
          rowLabels: rows.length ? rows : ['A'],
          seatsPerRow: Math.max(2, Number(s.seatsPerRow) || 10)
        };
      });

      const bodyPayload = {
        title: newEvent.title,
        tagline: newEvent.tagline,
        description: newEvent.description,
        category: newEvent.category,
        mode: newEvent.mode,
        coverImage: newEvent.coverImage,
        startDate: start.toISOString(),
        endDate: end.toISOString(),
        venue: { name: newEvent.venueName, city: newEvent.city, country: 'India' }
      };

      if (newEvent.mode === 'virtual') {
        bodyPayload.ticketTiers = [
          {
            name: newEvent.tierName || 'Virtual Pass',
            price: Math.max(0, Number(newEvent.tierPrice) || 0),
            capacity: Math.max(1, Number(newEvent.tierCapacity) || 250),
            perks: ['Livestream Access'],
            color: 'violet'
          }
        ];
      } else {
        bodyPayload.seatMap = {
          enabled: true,
          stageLabel: 'MAIN AUDITORIUM STAGE',
          layoutType: 'theater',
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
      }

      await apiRequest('/events', {
        method: 'POST',
        body: bodyPayload
      });
      toast('Event created and published!', 'success');
      setCreateOpen(false);
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleCheckIn = async (codeOverride) => {
    const code = (codeOverride || checkInCode).trim();
    if (!code) return;
    try {
      const res = await apiRequest('/tickets/check-in', {
        method: 'POST',
        body: { codeOrPayload: code, eventId: selectedEventId || undefined }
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
    try {
      await apiRequest('/vendors/rfps', { method: 'POST', body: rfpForm });
      toast('Open Vendor RFP published with AI SOW clauses!', 'success');
      setRfpForm((f) => ({ ...f, deliverableTitle: '', deliverableNotes: '' }));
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
              sendEmailNow: staffForm.sendEmailNow
            }
          : {
              eventId: staffForm.eventId,
              name: staffForm.name,
              email: staffForm.email,
              password: staffForm.password,
              phone: staffForm.phone,
              staffRole: staffForm.staffRole,
              assignedGate: staffForm.assignedGate,
              shiftStart: staffForm.shiftStart,
              shiftEnd: staffForm.shiftEnd,
              counterNotes: staffForm.counterNotes,
              sendEmailNow: staffForm.sendEmailNow
            };

      const res = await apiRequest('/staff/assign', { method: 'POST', body: payload });
      toast(
        res.emailSent
          ? 'Ground staff added & credentials/login email dispatched!'
          : 'Ground staff added to roster. Use "Mail Credentials" to send their login link anytime.',
        'success'
      );
      setStaffModalOpen(false);
      setStaffForm((f) => ({ ...f, name: '', email: '', password: '', phone: '', counterNotes: '', sendEmailNow: true }));
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleSendStaffCredentials = async (e) => {
    e.preventDefault();
    if (!mailStaffTarget) return;
    setMailingStaff(true);
    try {
      const res = await apiRequest(`/staff/${mailStaffTarget._id}/send-credentials`, {
        method: 'POST',
        body: mailStaffForm
      });
      setLastMailedResult({
        staffName: mailStaffTarget.staffUser?.name,
        email: res.emailDelivery?.recipient || mailStaffTarget.staffUser?.email,
        mode: res.emailDelivery?.mode,
        tempPassword: res.generatedTemporaryPassword || mailStaffForm.temporaryPassword || ''
      });
      toast(
        `Login credentials & website link mailed to ${mailStaffTarget.staffUser?.email} (${res.emailDelivery?.mode === 'smtp_live' ? 'SMTP live' : 'preview'})!`,
        'success'
      );
      setMailStaffTarget(null);
      setMailStaffForm({ resetPassword: true, temporaryPassword: '', customMessage: '' });
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setMailingStaff(false);
    }
  };

  const handleRemoveStaff = async (assignmentId) => {
    try {
      await apiRequest(`/staff/${assignmentId}`, { method: 'DELETE' });
      toast('Staff assignment removed.', 'info');
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const openSeatDesigner = (ev) => {
    setSeatDesignerEvent(ev);
    const existing = ev.seatMap?.sections?.length
      ? ev.seatMap.sections
      : [
          { name: 'VIP Front Lounge', tierName: ev.ticketTiers?.[ev.ticketTiers.length - 1]?.name || 'VIP Pass', color: 'amber', price: 8999, rowLabels: ['A', 'B'], seatsPerRow: 10 },
          { name: 'Prime Orchestra', tierName: ev.ticketTiers?.[0]?.name || 'General Pass', color: 'cyan', price: 2999, rowLabels: ['C', 'D', 'E'], seatsPerRow: 12 }
        ];
    setSeatDraft({
      enabled: ev.seatMap?.enabled ?? true,
      stageLabel: ev.seatMap?.stageLabel || 'MAIN STAGE • PROSCENIUM',
      layoutType: ev.seatMap?.layoutType || 'theater',
      sections: existing.map((s) => ({ ...s, rowLabelsText: (s.rowLabels || []).join(', ') }))
    });
  };

  const saveSeatStructure = async (e) => {
    e.preventDefault();
    if (!seatDesignerEvent) return;
    try {
      const cleanedSections = seatDraft.sections.map((s) => ({
        name: s.name,
        tierName: s.name,
        color: s.color || 'cyan',
        price: Number(s.price) || 0,
        seatsPerRow: Number(s.seatsPerRow) || 10,
        rowLabels: (s.rowLabelsText || '').split(',').map((r) => r.trim().toUpperCase()).filter(Boolean)
      }));
      await apiRequest(`/events/${seatDesignerEvent._id}`, {
        method: 'PUT',
        body: {
          seatMap: {
            enabled: seatDraft.enabled,
            stageLabel: seatDraft.stageLabel,
            layoutType: seatDraft.layoutType,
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

  const summary = analytics?.summary || {};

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
        { id: 'checkin', label: 'QR Camera Scanner', icon: QrCode, badge: summary.checkedInCount || 0 },
        { id: 'staff', label: 'Ground Staff Roster', icon: Shield, badge: staffRoster.length },
        { id: 'vendors', label: 'RFPs, Escrow & Stalls', icon: Building2, badge: rfps.length + vendorTasks.length },
        { id: 'billing', label: 'Treasury & Plans', icon: Landmark },
        { id: 'analytics', label: 'Analytics & Reports', icon: TrendingUp }
      ]}
      actions={
        <>
          <NeonButton variant="glass" size="sm" onClick={() => setAnnounceOpen(true)}>
            <Megaphone className="w-4 h-4 text-[#E11D48]" /> Announce
          </NeonButton>
          <NeonButton variant="glass" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="w-4 h-4" /> Manual Event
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
              return (
                <GlassCard key={ev._id} className="overflow-hidden flex flex-col">
                  <div className="relative h-44 overflow-hidden border-b border-[#E4E4E7]">
                    <img src={imgSrc} alt={ev.title} className="w-full h-full object-cover" />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#18181B]/80 via-[#18181B]/25 to-transparent" />
                    <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-1.5">
                        <StatusBadge color="emerald">{ev.category}</StatusBadge>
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
                      <p className="text-xs text-white/90">{ev.venue?.name} • {ev.venue?.city} • {sold}/{cap} booked ({pct}%)</p>
                    </div>
                  </div>

                  <div className="p-5 space-y-4 flex-1 flex flex-col justify-between">
                    <div className="flex flex-wrap gap-2">
                      {(ev.ticketTiers || []).map((t) => (
                        <span key={t._id} className="text-xs px-2.5 py-1 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-[#18181B] font-mono tabular-nums">
                          {t.name}: <strong className="text-[#065F46]">{t.price === 0 ? 'Free' : formatINR(t.price)}</strong> ({t.sold}/{t.capacity})
                        </span>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E4E4E7]">
                      <NeonButton size="sm" variant="amber" onClick={() => handleAnalyzePricing(ev._id)}>
                        <TrendingUp className="w-3.5 h-3.5" /> Dynamic Pricing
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
                <label className="text-xs font-semibold text-[#18181B] block mb-1">Target Event</label>
                <select
                  value={selectedEventId}
                  onChange={(e) => setSelectedEventId(e.target.value)}
                  className="glass-input w-full rounded-xl px-3.5 py-2 text-xs"
                >
                  {events.map((ev) => {
                    const liveNow = isEventLiveNow(ev);
                    const tag = liveNow
                      ? 'LIVE NOW'
                      : ev.status === 'cancelled'
                      ? 'CANCELLED'
                      : ev.status === 'completed' || (ev.endDate && new Date(ev.endDate).getTime() < Date.now())
                      ? 'ENDED'
                      : 'SCHEDULED';
                    return (
                      <option key={ev._id} value={ev._id}>
                        {ev.title} ({tag})
                      </option>
                    );
                  })}
                </select>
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
                  <select
                    value={selectedEventId}
                    onChange={(e) => setSelectedEventId(e.target.value)}
                    className="glass-input rounded-xl px-3.5 py-2 text-xs font-semibold"
                  >
                    {events.map((ev) => <option key={ev._id} value={ev._id}>{ev.title}</option>)}
                  </select>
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
                      <label className="text-xs font-semibold text-[#18181B] block mb-1">Target Event *</label>
                      <select
                        required
                        value={bulkEvent?._id || ''}
                        onChange={(e) => {
                          const chosen = activeBulkEvents.find((ev) => ev._id === e.target.value);
                          setBulkForm((f) => ({
                            ...f,
                            eventId: e.target.value,
                            tierId: chosen?.ticketTiers?.[0]?._id || ''
                          }));
                        }}
                        className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                      >
                        {activeBulkEvents.length === 0 ? (
                          <option value="">No active events available</option>
                        ) : (
                          activeBulkEvents.map((ev) => (
                            <option key={ev._id} value={ev._id}>{ev.title}</option>
                          ))
                        )}
                      </select>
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
              <select value={selectedEventId} onChange={(e) => setSelectedEventId(e.target.value)} className="glass-input rounded-xl px-3.5 py-2 text-xs">
                {events.map((ev) => <option key={ev._id} value={ev._id}>{ev.title}</option>)}
              </select>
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
        <GlassCard className="p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-[#18181B] font-display flex items-center gap-2">
                <Shield className="w-5 h-5 text-[#065F46]" /> Ground Staff &amp; Gate Crew Roster
              </h2>
              <p className="text-xs text-[#71717A] mt-0.5">
                Hire employees, assign them to specific events and gates, and monitor live QR check-in throughput.
              </p>
            </div>
            <NeonButton variant="emerald" size="sm" onClick={() => setStaffModalOpen(true)}>
              <UserPlus className="w-4 h-4" /> Add Ground Staff
            </NeonButton>
          </div>

          {lastMailedResult && (
            <div className="p-3.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-0.5">
                <p className="font-bold text-[#065F46]">
                  Credentials &amp; Login Link Sent to {lastMailedResult.staffName} ({lastMailedResult.email})
                </p>
                <p className="text-[#18181B]">
                  Website Login: <span className="font-mono text-[#065F46]">{window.location.origin}/auth</span>
                  {lastMailedResult.tempPassword && (
                    <> • Temporary Password: <span className="font-mono font-bold text-[#065F46]">{lastMailedResult.tempPassword}</span></>
                  )}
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
              {staffRoster.map((st) => (
                <div key={st._id} className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge color="emerald">{st.employeeCode}</StatusBadge>
                        <StatusBadge color={st.status === 'active' ? 'cyan' : 'amber'}>{st.status.replace('_', ' ')}</StatusBadge>
                        <StatusBadge color={st.lastCredentialsEmailedAt ? 'emerald' : 'amber'}>
                          {st.lastCredentialsEmailedAt
                            ? `Mailed ${new Date(st.lastCredentialsEmailedAt).toLocaleDateString('en-IN')}`
                            : 'Credentials Not Mailed'}
                        </StatusBadge>
                      </div>
                      <p className="font-bold text-[#18181B] mt-1.5">{st.staffUser?.name}</p>
                      <p className="text-xs font-mono text-[#71717A]">{st.staffUser?.email} • {st.staffUser?.phone || 'On file'}</p>
                    </div>
                    <button onClick={() => handleRemoveStaff(st._id)} className="p-1.5 rounded-lg bg-[#FFF1F2] text-[#E11D48] cursor-pointer" title="Remove Assignment">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="p-3 rounded-xl bg-white border border-[#E4E4E7] text-xs space-y-1">
                    <p className="text-[#18181B] font-semibold">{st.event?.title}</p>
                    <p className="text-[#71717A]">{st.staffRole} • <span className="text-[#065F46] font-semibold">{st.assignedGate}</span></p>
                    <p className="text-[#71717A] font-mono">Shift: {st.shiftStart} – {st.shiftEnd} • Check-Ins: <strong className="text-[#065F46]">{st.checkInsProcessed}</strong></p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] font-mono text-[#71717A] truncate">
                      Portal: {window.location.origin}/auth
                    </span>
                    <NeonButton
                      size="sm"
                      variant="emerald"
                      onClick={() => {
                        setMailStaffTarget(st);
                        setMailStaffForm({ resetPassword: true, temporaryPassword: '', customMessage: '' });
                      }}
                    >
                      <Mail className="w-3.5 h-3.5" /> Mail Credentials &amp; Login Link
                    </NeonButton>
                  </div>

                  {st.incidents?.length > 0 && (
                    <div className="p-2.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#B45309]">
                      Latest Gate Alert: {st.incidents[0].message}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}

      {/* TAB 5: REAL-WORLD VENDOR CONTRACTING, COMMUNICATION & ESCROW MILESTONES */}
      {tab === 'vendors' && (
        <div className="space-y-6">
          {/* Open RFP Posting & Escrow Pipeline */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <GlassCard className="lg:col-span-5 p-6 space-y-4">
              <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
                <FileText className="w-5 h-5 text-[#065F46]" /> Post Open Vendor Tender (RFP)
              </h2>
              <form onSubmit={handleCreateRfp} className="space-y-3">
                <select value={rfpForm.eventId} onChange={(e) => setRfpForm({ ...rfpForm, eventId: e.target.value })} className="glass-input w-full rounded-xl px-3.5 py-2.5 text-xs">
                  {events.map((ev) => <option key={ev._id} value={ev._id}>{ev.title}</option>)}
                </select>
                <select value={rfpForm.shopCategory} onChange={(e) => setRfpForm({ ...rfpForm, shopCategory: e.target.value })} className="glass-input w-full rounded-xl px-3.5 py-2.5 text-xs">
                  {['Stage & Acoustic AV Production', 'Catering & Hospitality', 'Security & Crowd Control', 'Badge Printing & Registration', 'Photography & Livestream', 'Booth Fabrication & Signage'].map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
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
                <NeonButton type="submit" variant="cyan" className="w-full">
                  Publish Open RFP &amp; Auto-Generate SOW
                </NeonButton>
              </form>
            </GlassCard>

            <GlassCard className="lg:col-span-7 p-6 space-y-3">
              <h2 className="text-lg font-bold text-[#18181B] font-display">Vendor Tenders, Escrow &amp; Sign-Off Queue</h2>
              {rfps.length === 0 ? (
                <p className="text-xs text-[#71717A] py-6 text-center">No RFPs posted yet.</p>
              ) : (
                <div className="space-y-3">
                  {rfps.map((rfp) => (
                    <div key={rfp._id} className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge color={rfp.rfpStatus === 'released' ? 'emerald' : rfp.rfpStatus === 'revision_requested' ? 'rose' : rfp.rfpStatus === 'delivered' ? 'amber' : 'cyan'}>
                              {rfp.rfpStatus.replace(/_/g, ' ').toUpperCase()}
                            </StatusBadge>
                            <span className="font-mono text-xs text-[#71717A]">{rfp.boothCode}</span>
                            <span className="text-[11px] text-[#71717A]">• {rfp.shopCategory}</span>
                          </div>
                          <p className="font-bold text-[#18181B] mt-1">{rfp.deliverableTitle}</p>
                          <p className="text-xs text-[#71717A]">
                            Vendor: <strong className="text-[#18181B]">{rfp.companyName}</strong> • {rfp.event?.title}
                          </p>
                        </div>
                        <div className="text-right font-mono">
                          <p className="font-bold text-[#065F46]">{formatINR(rfp.escrowAmount || rfp.sponsorshipValue)}</p>
                          {rfp.platformCutAmount > 0 && (
                            <p className="text-[10px] text-[#71717A]">Platform Fee: {formatINR(rfp.platformCutAmount)}</p>
                          )}
                        </div>
                      </div>

                      {(rfp.proposals || []).length > 0 && ['open_rfp', 'bid_submitted'].includes(rfp.rfpStatus) && (
                        <div className="p-3.5 rounded-xl bg-white border border-[#E4E4E7] space-y-2 text-xs">
                          <p className="font-bold text-[#18181B]">Competing Vendor Proposals ({rfp.proposals.length})</p>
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
                                    onClick={() => handleAwardProposal(rfp._id, prop._id)}
                                  >
                                    {isSelected ? 'Awarded Quote' : 'Award Contract'}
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
                  ))}
                </div>
              )}
            </GlassCard>
          </div>

          {/* Direct Verified Vendor Work Orders & Exhibition Booths */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <GlassCard className="lg:col-span-5 p-6 space-y-4">
              <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
                <Building2 className="w-5 h-5 text-[#B45309]" /> Assign Verified Vendor Directly
              </h2>
              <form onSubmit={handleAssignVendor} className="space-y-3">
                <select value={vendorForm.eventId} onChange={(e) => setVendorForm({ ...vendorForm, eventId: e.target.value })} className="glass-input w-full rounded-xl px-3.5 py-2.5 text-xs">
                  {events.map((ev) => <option key={ev._id} value={ev._id}>{ev.title}</option>)}
                </select>
                <select value={vendorForm.vendorId} onChange={(e) => setVendorForm({ ...vendorForm, vendorId: e.target.value })} className="glass-input w-full rounded-xl px-3.5 py-2.5 text-xs">
                  {vendors.map((v) => (
                    <option key={v._id} value={v._id}>
                      {v.name} — {v.organization || v.email} ({v.metrics?.completedContracts || 0} completed • {v.verificationStatus === 'approved' ? 'Verified' : 'Pending'})
                    </option>
                  ))}
                </select>
                <select value={vendorForm.contractType} onChange={(e) => setVendorForm({ ...vendorForm, contractType: e.target.value })} className="glass-input w-full rounded-xl px-3.5 py-2.5 text-xs">
                  <option value="service_payout">Direct Vendor Work Order (Organizer Pays Vendor)</option>
                  <option value="exhibitor_booth">Exhibition Booth Allocation (Vendor Pays)</option>
                  <option value="sponsor_inbound">Sponsor Pavilion Agreement (Vendor Pays)</option>
                </select>
                <div className="grid grid-cols-2 gap-3">
                  <input value={vendorForm.boothCode} onChange={(e) => setVendorForm({ ...vendorForm, boothCode: e.target.value })} placeholder="Contract / Booth Code" className="glass-input rounded-xl px-3.5 py-2 text-xs font-mono" />
                  <input type="number" value={vendorForm.stallRent} onChange={(e) => setVendorForm({ ...vendorForm, stallRent: Number(e.target.value) })} placeholder="Fee / Budget ₹" className="glass-input rounded-xl px-3.5 py-2 text-xs font-mono" />
                </div>
                {vendorForm.contractType !== 'service_payout' && (
                  <div className="grid grid-cols-2 gap-3">
                    <input type="number" value={vendorForm.setupCost} onChange={(e) => setVendorForm({ ...vendorForm, setupCost: Number(e.target.value) })} placeholder="Setup Cost ₹" className="glass-input rounded-xl px-3.5 py-2 text-xs font-mono" />
                    <input type="number" value={vendorForm.securityDeposit} onChange={(e) => setVendorForm({ ...vendorForm, securityDeposit: Number(e.target.value) })} placeholder="Deposit ₹" className="glass-input rounded-xl px-3.5 py-2 text-xs font-mono" />
                  </div>
                )}
                <input required value={vendorForm.deliverableTitle} onChange={(e) => setVendorForm({ ...vendorForm, deliverableTitle: e.target.value })} placeholder="Deliverable scope / agreement title..." className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm" />
                <NeonButton type="submit" variant="amber" className="w-full">Issue Work Order &amp; Notify Vendor</NeonButton>
              </form>
            </GlassCard>

            <GlassCard className="lg:col-span-7 p-6 space-y-3">
              <h2 className="text-lg font-bold text-[#18181B] font-display">Assigned Vendors, Booths &amp; Direct Conversations</h2>
              {vendorTasks.filter((t) => t.contractType !== 'rfp_escrow').map((t) => {
                const isPayout = t.contractType === 'service_payout';
                const netAmount = t.netPayableAmount || t.sponsorshipValue;
                return (
                  <div key={t._id} className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap gap-1.5 mb-1">
                          <StatusBadge color={isPayout ? 'cyan' : 'amber'}>{isPayout ? 'Service Work Order' : 'Exhibition Booth'}</StatusBadge>
                          <StatusBadge color={t.paymentStatus === 'paid' || t.paymentStatus === 'settled' ? 'emerald' : 'rose'}>{t.paymentStatus.replace(/_/g, ' ')}</StatusBadge>
                          <StatusBadge color="slate">{t.milestoneProgress ?? (t.status === 'approved' ? 100 : 40)}% Complete</StatusBadge>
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
                        <NeonButton size="sm" variant="emerald" onClick={() => handleSettlePayout(t._id)}>Release Payout</NeonButton>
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
            <div className="flex justify-end gap-3 pt-2">
              <NeonButton variant="glass" onClick={() => setPricingModal(null)}>Close</NeonButton>
              <NeonButton variant="amber" onClick={() => handleApplyPricing(pricingModal.eventId)}>
                <Sparkles className="w-4 h-4" /> Apply Prices Live
              </NeonButton>
            </div>
          </div>
        )}
      </Modal>

      {/* Manual Create Event Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Publish New Event">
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
          <div className="grid grid-cols-2 gap-3">
            <input value={newEvent.venueName} onChange={(e) => setNewEvent({ ...newEvent, venueName: e.target.value })} placeholder="Venue Name" className="glass-input rounded-xl px-3 py-2 text-sm" />
            <input value={newEvent.city} onChange={(e) => setNewEvent({ ...newEvent, city: e.target.value })} placeholder="City" className="glass-input rounded-xl px-3 py-2 text-sm" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-[#18181B] block mb-1">Start Date &amp; Time *</label>
              <input
                required
                type="datetime-local"
                value={newEvent.startDate}
                onChange={(e) => setNewEvent({ ...newEvent, startDate: e.target.value })}
                className="glass-input w-full rounded-xl px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#18181B] block mb-1">Closing Date &amp; Time *</label>
              <input
                required
                type="datetime-local"
                value={newEvent.endDate}
                onChange={(e) => setNewEvent({ ...newEvent, endDate: e.target.value })}
                className="glass-input w-full rounded-xl px-3 py-2 text-xs font-mono"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <select value={newEvent.category} onChange={(e) => setNewEvent({ ...newEvent, category: e.target.value })} className="glass-input rounded-xl px-3 py-2 text-sm">
              {['AI & Tech', 'Business & Leadership', 'Design & Creative', 'Music & Culture', 'Health & Science', 'Startup & VC'].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <select value={newEvent.mode} onChange={(e) => setNewEvent({ ...newEvent, mode: e.target.value })} className="glass-input rounded-xl px-3 py-2 text-sm">
              <option value="hybrid">Hybrid</option>
              <option value="in-person">In-Person</option>
              <option value="virtual">Virtual</option>
            </select>
          </div>
          {newEvent.mode === 'virtual' ? (
            <div className="grid grid-cols-3 gap-3">
              <input value={newEvent.tierName} onChange={(e) => setNewEvent({ ...newEvent, tierName: e.target.value })} placeholder="Virtual Pass Name" className="glass-input rounded-xl px-3 py-2 text-sm" />
              <input type="number" min={0} value={newEvent.tierPrice} onChange={(e) => setNewEvent({ ...newEvent, tierPrice: e.target.value })} placeholder="Price ₹" className="glass-input rounded-xl px-3 py-2 text-sm font-mono" />
              <input type="number" min={1} value={newEvent.tierCapacity} onChange={(e) => setNewEvent({ ...newEvent, tierCapacity: e.target.value })} placeholder="Capacity" className="glass-input rounded-xl px-3 py-2 text-sm font-mono" />
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[#18181B]">Venue Seat Section Pricing (Single Source of Truth)</span>
                <span className="text-[11px] font-mono text-[#065F46]">Ticket tiers sync to seat prices</span>
              </div>
              {newEvent.seatSections.map((sec, idx) => (
                <div key={idx} className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <input
                    value={sec.name}
                    onChange={(e) => {
                      const next = [...newEvent.seatSections];
                      next[idx] = { ...next[idx], name: e.target.value };
                      setNewEvent({ ...newEvent, seatSections: next });
                    }}
                    placeholder="Seat Section"
                    className="glass-input rounded-xl px-2.5 py-1.5"
                  />
                  <input
                    value={sec.rowLabelsText}
                    onChange={(e) => {
                      const next = [...newEvent.seatSections];
                      next[idx] = { ...next[idx], rowLabelsText: e.target.value };
                      setNewEvent({ ...newEvent, seatSections: next });
                    }}
                    placeholder="Rows: A, B"
                    className="glass-input rounded-xl px-2.5 py-1.5 font-mono uppercase"
                  />
                  <input
                    type="number"
                    min={2}
                    max={24}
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
                    placeholder="Seat Price ₹"
                    className="glass-input rounded-xl px-2.5 py-1.5 font-mono"
                  />
                </div>
              ))}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <NeonButton variant="glass" onClick={() => setCreateOpen(false)}>Cancel</NeonButton>
            <NeonButton type="submit" variant="cyan">Publish Event</NeonButton>
          </div>
        </form>
      </Modal>

      {/* Broadcast Announcement Modal */}
      <Modal open={announceOpen} onClose={() => setAnnounceOpen(false)} title="Broadcast Live Announcement">
        <form onSubmit={handleBroadcast} className="space-y-4">
          <select value={announceForm.eventId} onChange={(e) => setAnnounceForm({ ...announceForm, eventId: e.target.value })} className="glass-input w-full rounded-xl px-4 py-2.5 text-sm">
            {events.map((ev) => <option key={ev._id} value={ev._id}>{ev.title}</option>)}
          </select>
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
            <input value={seatDraft.stageLabel} onChange={(e) => setSeatDraft({ ...seatDraft, stageLabel: e.target.value })} placeholder="Stage Label" className="glass-input rounded-xl px-3 py-2 text-xs" />
            <select value={seatDraft.layoutType} onChange={(e) => setSeatDraft({ ...seatDraft, layoutType: e.target.value })} className="glass-input rounded-xl px-3 py-2 text-xs">
              <option value="theater">Theater / Cinema</option>
              <option value="arena">360° Arena</option>
              <option value="conference">Conference Hall</option>
            </select>
          </div>
          <p className="text-[11px] text-[#065F46] bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl px-3 py-2">
            Venue ticket tiers &amp; checkout pricing are controlled strictly by these Seat Section prices.
          </p>
          <div className="space-y-3">
            {seatDraft.sections.map((sec, idx) => (
              <div key={idx} className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <input value={sec.name} onChange={(e) => { const c = [...seatDraft.sections]; c[idx] = { ...c[idx], name: e.target.value }; setSeatDraft({ ...seatDraft, sections: c }); }} placeholder="Section Name" className="glass-input rounded-xl px-3 py-1.5 text-xs" />
                <input value={sec.rowLabelsText} onChange={(e) => { const c = [...seatDraft.sections]; c[idx] = { ...c[idx], rowLabelsText: e.target.value }; setSeatDraft({ ...seatDraft, sections: c }); }} placeholder="Rows: A, B" className="glass-input rounded-xl px-3 py-1.5 text-xs font-mono" />
                <input type="number" min={2} max={20} value={sec.seatsPerRow} onChange={(e) => { const c = [...seatDraft.sections]; c[idx] = { ...c[idx], seatsPerRow: Number(e.target.value) }; setSeatDraft({ ...seatDraft, sections: c }); }} placeholder="Cols" className="glass-input rounded-xl px-3 py-1.5 text-xs font-mono" />
                <input type="number" min={0} value={sec.price} onChange={(e) => { const c = [...seatDraft.sections]; c[idx] = { ...c[idx], price: Number(e.target.value) }; setSeatDraft({ ...seatDraft, sections: c }); }} placeholder="Price ₹" className="glass-input rounded-xl px-3 py-1.5 text-xs font-mono" />
                <select value={sec.color} onChange={(e) => { const c = [...seatDraft.sections]; c[idx] = { ...c[idx], color: e.target.value }; setSeatDraft({ ...seatDraft, sections: c }); }} className="glass-input rounded-xl px-3 py-1.5 text-xs">
                  {['amber', 'cyan', 'violet', 'emerald', 'rose'].map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
            ))}
          </div>
          <div className="flex justify-between gap-2">
            <NeonButton type="button" variant="glass" size="sm" onClick={() => setSeatDraft({ ...seatDraft, sections: [...seatDraft.sections, { name: 'New Section', tierName: 'General Pass', color: 'emerald', price: 1499, rowLabelsText: 'H, I', seatsPerRow: 10 }] })}>
              <Plus className="w-3.5 h-3.5" /> Add Section
            </NeonButton>
            <div className="flex gap-2">
              <NeonButton variant="glass" onClick={() => setSeatDesignerEvent(null)}>Cancel</NeonButton>
              <NeonButton type="submit" variant="cyan">Save Seat Layout</NeonButton>
            </div>
          </div>
        </form>
      </Modal>

      {/* Add / Assign Ground Staff Modal */}
      <Modal open={staffModalOpen} onClose={() => setStaffModalOpen(false)} title="Add Ground Staff Employee" subtitle="Create a new staff login or assign existing crew to an event gate.">
        <form onSubmit={handleAssignStaff} className="space-y-4">
          <div className="flex p-1 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7]">
            <button type="button" onClick={() => setStaffForm({ ...staffForm, mode: 'new' })} className={`flex-1 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${staffForm.mode === 'new' ? 'bg-[#065F46] text-white' : 'text-[#71717A]'}`}>
              Create New Employee
            </button>
            <button type="button" onClick={() => setStaffForm({ ...staffForm, mode: 'existing' })} className={`flex-1 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${staffForm.mode === 'existing' ? 'bg-[#065F46] text-white' : 'text-[#71717A]'}`}>
              Assign Existing Staff
            </button>
          </div>
          <select required value={staffForm.eventId} onChange={(e) => setStaffForm({ ...staffForm, eventId: e.target.value })} className="glass-input w-full rounded-xl px-4 py-2.5 text-sm">
            {events.map((ev) => <option key={ev._id} value={ev._id}>{ev.title}</option>)}
          </select>
          {staffForm.mode === 'existing' ? (
            <select value={staffForm.existingStaffId} onChange={(e) => setStaffForm({ ...staffForm, existingStaffId: e.target.value })} className="glass-input w-full rounded-xl px-4 py-2.5 text-sm">
              {staffDirectory.map((s) => <option key={s._id} value={s._id}>{s.name} ({s.email})</option>)}
            </select>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input required value={staffForm.name} onChange={(e) => setStaffForm({ ...staffForm, name: e.target.value })} placeholder="Employee Full Name" className="glass-input rounded-xl px-3.5 py-2 text-sm" />
              <input required type="email" value={staffForm.email} onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })} placeholder="staff.name@eventra.in" className="glass-input rounded-xl px-3.5 py-2 text-sm" />
              <PasswordInput
                required
                autoComplete="new-password"
                value={staffForm.password}
                onChange={(e) => setStaffForm({ ...staffForm, password: e.target.value })}
                placeholder="Min 6 characters"
              />
              <input value={staffForm.phone} onChange={(e) => setStaffForm({ ...staffForm, phone: e.target.value })} placeholder="Phone (+91 ...)" className="glass-input rounded-xl px-3.5 py-2 text-sm" />
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <select value={staffForm.staffRole} onChange={(e) => setStaffForm({ ...staffForm, staffRole: e.target.value })} className="glass-input rounded-xl px-3.5 py-2 text-sm">
              {['Gate Check-In Officer', 'Box Office / Manual Counter', 'VIP Concierge', 'Stage Coordinator', 'Vendor Liaison', 'Security Lead'].map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            <input required value={staffForm.assignedGate} onChange={(e) => setStaffForm({ ...staffForm, assignedGate: e.target.value })} placeholder="Assigned Gate / Counter #" className="glass-input rounded-xl px-3.5 py-2 text-sm" />
          </div>
          <input
            value={staffForm.counterNotes}
            onChange={(e) => setStaffForm({ ...staffForm, counterNotes: e.target.value })}
            placeholder="Counter Desk Instructions / Shift Brief (sent in staff onboarding email)"
            className="glass-input w-full rounded-xl px-3.5 py-2 text-xs"
          />
          <label className="flex items-center gap-2.5 text-xs text-[#065F46] bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl px-3 py-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={staffForm.sendEmailNow}
              onChange={(e) => setStaffForm({ ...staffForm, sendEmailNow: e.target.checked })}
              className="w-4 h-4 accent-[#065F46]"
            />
            Email login credentials, temporary password, counter assignment, and website login link upon saving (you can also re-mail anytime from the roster).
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
            <NeonButton type="submit" variant="emerald">Save &amp; Assign Staff</NeonButton>
          </div>
        </form>
      </Modal>

      {/* Mail Credentials & Website Login Link Modal */}
      <Modal
        open={Boolean(mailStaffTarget)}
        onClose={() => setMailStaffTarget(null)}
        title="Mail Staff Credentials & Login Link"
        subtitle={mailStaffTarget ? `Send clean login details and Eventra portal link to ${mailStaffTarget.staffUser?.name}` : ''}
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
              <p className="font-mono text-[#065F46]">Website Login Link: {window.location.origin}/auth</p>
            </div>

            <div className="space-y-2">
              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-[#E4E4E7] bg-white cursor-pointer">
                <input
                  type="radio"
                  name="credResetMode"
                  checked={mailStaffForm.resetPassword}
                  onChange={() => setMailStaffForm((f) => ({ ...f, resetPassword: true }))}
                  className="mt-0.5 accent-[#065F46]"
                />
                <div>
                  <p className="font-semibold text-[#18181B] flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-[#065F46]" /> Issue &amp; Email Fresh Temporary Password + Login Link
                  </p>
                  <p className="text-[#71717A] mt-0.5">Generates a new working password (or enter one below), updates the staff account, and sends clean credentials.</p>
                </div>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-[#E4E4E7] bg-white cursor-pointer">
                <input
                  type="radio"
                  name="credResetMode"
                  checked={!mailStaffForm.resetPassword}
                  onChange={() => setMailStaffForm((f) => ({ ...f, resetPassword: false, temporaryPassword: '' }))}
                  className="mt-0.5 accent-[#065F46]"
                />
                <div>
                  <p className="font-semibold text-[#18181B]">Email Website Login Link &amp; Shift Details Only</p>
                  <p className="text-[#71717A] mt-0.5">Keeps their existing password unchanged and sends the portal URL + gate assignment.</p>
                </div>
              </label>
            </div>

            {mailStaffForm.resetPassword && (
              <div>
                <label className="font-semibold text-[#18181B] block mb-1">Custom Password (Optional, min 6 chars)</label>
                <PasswordInput
                  required={false}
                  autoComplete="new-password"
                  value={mailStaffForm.temporaryPassword}
                  onChange={(e) => setMailStaffForm((f) => ({ ...f, temporaryPassword: e.target.value }))}
                  placeholder="Blank = auto-generate temporary password"
                />
              </div>
            )}

            <div>
              <label className="font-semibold text-[#18181B] block mb-1">Message / Reporting Instructions (Optional)</label>
              <textarea
                rows={2}
                value={mailStaffForm.customMessage}
                onChange={(e) => setMailStaffForm((f) => ({ ...f, customMessage: e.target.value }))}
                placeholder="e.g., Please report at Gate 1 by 8:00 AM with your ID badge."
                className="glass-input w-full rounded-xl px-3.5 py-2 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <NeonButton variant="glass" onClick={() => setMailStaffTarget(null)}>Cancel</NeonButton>
              <NeonButton type="submit" variant="emerald" disabled={mailingStaff}>
                <Send className="w-3.5 h-3.5" /> {mailingStaff ? 'Sending Mail...' : 'Send Credentials Email'}
              </NeonButton>
            </div>
          </form>
        )}
      </Modal>
    </DashboardLayout>
  );
}
