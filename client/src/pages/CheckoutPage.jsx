import React, { useEffect, useState, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  ArrowLeft, Tag, CheckCircle2, X,
  ShieldCheck, Armchair, Receipt, Ticket, Clock, Printer, Download, Users
} from 'lucide-react';
import { apiRequest } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useSocket } from '../context/SocketContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { GlassCard, NeonButton, StatusBadge } from '../components/ui/GlassUI.jsx';
import { SeatMapPicker } from '../components/events/SeatMapPicker.jsx';
import { PaymentGatewayModal } from '../components/events/PaymentGatewayModal.jsx';
import { formatINR, getEventLifecycle } from '../utils/format.js';
import { downloadTicketPDF, downloadTaxInvoicePDF } from '../utils/pdfGenerators.js';

export function CheckoutPage() {
  const { eventId } = useParams();
  const { user } = useAuth();
  const { socket } = useSocket();
  const { toast } = useToast();

  const [event, setEvent] = useState(null);
  const [seatQuota, setSeatQuota] = useState({ maxPerUser: 4, bookedCount: 0, remaining: 4, bookedSeats: [] });
  const [loading, setLoading] = useState(true);
  const [bookingMode, setBookingMode] = useState('seats');
  const [selectedSeats, setSelectedSeats] = useState([]);
  const [aiPicking, setAiPicking] = useState(false);
  const [aiReason, setAiReason] = useState('');
  const [holdSeconds, setHoldSeconds] = useState(600);
  const [selectedTierId, setSelectedTierId] = useState('');
  const [quantity, setQuantity] = useState(1);

  const [promoCode, setPromoCode] = useState('');
  const [verifiedPromo, setVerifiedPromo] = useState(null);
  const [validatingPromo, setValidatingPromo] = useState(false);
  const [payerName, setPayerName] = useState(user?.name || '');
  const [guestForms, setGuestForms] = useState([]);
  const [processing, setProcessing] = useState(false);
  const [pendingOrder, setPendingOrder] = useState(null);
  const [receipt, setReceipt] = useState(null);

  const loadEvent = useCallback(async () => {
    try {
      const res = await apiRequest(`/events/${eventId}`);
      setEvent(res.event);
      if (res.userSeatQuota) {
        setSeatQuota(res.userSeatQuota);
        if (res.userSeatQuota.remaining > 0) {
          setQuantity((q) => Math.min(q, res.userSeatQuota.remaining));
        }
      }
      if (res.event?.ticketTiers?.length && !selectedTierId) {
        setSelectedTierId(res.event.ticketTiers[0]._id);
      }
      if (!res.event?.seatMap?.enabled) {
        setBookingMode('tier');
      }
      setVerifiedPromo((prev) => {
        if (!prev) return null;
        const fresh = (res.event?.promoCodes || []).find(
          (p) => p.code.toUpperCase() === prev.code.toUpperCase()
        );
        return fresh && !fresh.alreadyUsed && fresh.active !== false ? { ...prev, ...fresh } : null;
      });
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [eventId, selectedTierId, toast]);

  useEffect(() => {
    loadEvent();
  }, [loadEvent]);

  useEffect(() => {
    if (!socket || !eventId) return;
    socket.emit('join:event', eventId);
    const onSeatsUpdated = () => loadEvent();
    socket.on('seats:updated', onSeatsUpdated);
    return () => {
      socket.emit('leave:event', eventId);
      socket.off('seats:updated', onSeatsUpdated);
    };
  }, [socket, eventId, loadEvent]);

  useEffect(() => {
    if (selectedSeats.length === 0) {
      setHoldSeconds(600);
      return;
    }
    const timer = setInterval(() => {
      setHoldSeconds((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [selectedSeats.length]);

  const activeTier = (event?.ticketTiers || []).find((t) => t._id === selectedTierId) || event?.ticketTiers?.[0];
  const isSeatCheckout = bookingMode === 'seats' && event?.seatMap?.enabled;
  const activeSeatCount = isSeatCheckout ? selectedSeats.length : quantity;

  useEffect(() => {
    setGuestForms((prev) =>
      Array.from({ length: activeSeatCount }, (_, idx) => {
        const seatLabel = isSeatCheckout ? selectedSeats[idx]?.seatId || '' : `Pass #${idx + 1}`;
        const existing = prev[idx] || {};
        if (idx === 0 && !existing.fullName) {
          return {
            seat: seatLabel,
            fullName: user?.name || '',
            email: user?.email || '',
            phone: user?.phone || '',
            ageGroup: existing.ageGroup || '26-35',
            dietaryPreference: existing.dietaryPreference || 'Veg',
            kitSize: existing.kitSize || 'L',
            accessibilityNeeds: existing.accessibilityNeeds || 'None',
            organizationOrRole: user?.organization || ''
          };
        }
        return {
          seat: seatLabel,
          fullName: existing.fullName || '',
          email: existing.email || '',
          phone: existing.phone || '',
          ageGroup: existing.ageGroup || '26-35',
          dietaryPreference: existing.dietaryPreference || 'Veg',
          kitSize: existing.kitSize || 'L',
          accessibilityNeeds: existing.accessibilityNeeds || 'None',
          organizationOrRole: existing.organizationOrRole || ''
        };
      })
    );
  }, [activeSeatCount, isSeatCheckout, selectedSeats, user?.name, user?.email, user?.phone, user?.organization]);

  const updateGuestField = (index, field, value) => {
    setGuestForms((prev) => prev.map((g, i) => (i === index ? { ...g, [field]: value } : g)));
  };
  const subtotal = isSeatCheckout
    ? selectedSeats.reduce((s, item) => s + item.price, 0)
    : (activeTier?.price || 0) * quantity;

  const computeClientCouponDiscount = (offer, baseSubtotal) => {
    if (!offer || baseSubtotal <= 0) return 0;
    const minReq = Number(offer.minBookingAmount || 0);
    if (minReq > 0 && baseSubtotal < minReq) return 0;
    const dType = offer.discountType === 'fixed' ? 'fixed' : 'percentage';
    const dVal = Number(offer.discountValue ?? offer.discountPercent ?? 0);
    let discount = dType === 'fixed' ? dVal : Math.round((baseSubtotal * dVal) / 100);
    const maxCap = Number(offer.maxDiscountAmount || 0);
    if (maxCap > 0 && discount > maxCap) discount = maxCap;
    return Math.min(baseSubtotal, Math.max(0, Math.round(discount)));
  };

  const formatCouponBadge = (offer) =>
    offer?.discountType === 'fixed'
      ? `${formatINR(offer.discountValue ?? offer.discountPercent ?? 0)} OFF`
      : `${offer?.discountValue ?? offer?.discountPercent ?? 0}% OFF`;

  const availablePromos = (event?.promoCodes || []).filter(
    (p) =>
      p.active !== false &&
      (!p.startsAt || new Date(p.startsAt).getTime() <= Date.now()) &&
      (!p.expiresAt || new Date(p.expiresAt).getTime() >= Date.now()) &&
      (!p.maxUses || (p.usedCount || 0) < p.maxUses)
  );

  const matchedPromo =
    verifiedPromo && verifiedPromo.code.toUpperCase() === promoCode.trim().toUpperCase()
      ? verifiedPromo
      : null;

  const handleApplyPromo = async (overrideCode) => {
    const clean = String(typeof overrideCode === 'string' ? overrideCode : promoCode).trim().toUpperCase();
    if (!clean) {
      setVerifiedPromo(null);
      toast('Enter a coupon code to apply.', 'info');
      return;
    }
    setPromoCode(clean);
    setValidatingPromo(true);
    try {
      const res = await apiRequest(`/events/${event._id}/promo-validate`, {
        method: 'POST',
        body: { code: clean, subtotal }
      });
      setVerifiedPromo(res.promo);
      const savedAmt = Number(res.promo?.calculatedDiscount ?? computeClientCouponDiscount(res.promo, subtotal));
      toast(
        `Applied ${res.promo.code} (${formatCouponBadge(res.promo)}${savedAmt > 0 ? ` • You save ${formatINR(savedAmt)}` : ''})`,
        'success'
      );
    } catch (err) {
      setVerifiedPromo(null);
      toast(err.message, 'error');
    } finally {
      setValidatingPromo(false);
    }
  };

  const handleRemovePromo = () => {
    const removedCode = verifiedPromo?.code || promoCode.trim().toUpperCase();
    setVerifiedPromo(null);
    setPromoCode('');
    if (removedCode) {
      toast(`Coupon ${removedCode} removed.`, 'info');
    }
  };
  const discountAmount = matchedPromo ? computeClientCouponDiscount(matchedPromo, subtotal) : 0;
  const netSubtotal = Math.max(0, subtotal - discountAmount);
  const platformFee = netSubtotal === 0 ? 0 : Math.max(25, Math.round(netSubtotal * 0.03));
  const taxAmount = netSubtotal === 0 ? 0 : Math.round(netSubtotal * 0.18);
  const grandTotal = netSubtotal + platformFee + taxAmount;

  const toggleSeat = (seatObj) => {
    setAiReason('');
    setSelectedSeats((prev) => {
      const exists = prev.some((s) => s.seatId === seatObj.seatId);
      if (exists) return prev.filter((s) => s.seatId !== seatObj.seatId);
      if (seatQuota.remaining === 0) {
        toast(`You already hold ${seatQuota.bookedCount} of ${seatQuota.maxPerUser} allowed seats for this event.`, 'error');
        return prev;
      }
      if (prev.length >= seatQuota.remaining) {
        toast(
          seatQuota.bookedCount > 0
            ? `Maximum 4 seats per user per event. You already own ${seatQuota.bookedCount} seat(s) and can pick up to ${seatQuota.remaining} more.`
            : 'Maximum 4 seats allowed per user per event.',
          'info'
        );
        return prev;
      }
      return [...prev, seatObj];
    });
  };

  const handleAIPickSeats = async (count, priority) => {
    if (seatQuota.remaining === 0) {
      toast('You already hold the maximum 4 seats allowed for this event.', 'error');
      return;
    }
    setAiPicking(true);
    try {
      const cappedCount = Math.min(count, seatQuota.remaining);
      const res = await apiRequest(`/ai/best-seats/${event._id}`, {
        method: 'POST',
        body: { count: cappedCount, priority }
      });
      setSelectedSeats(res.recommendation.seats || []);
      setAiReason(res.recommendation.reason || '');
      toast(`Selected seats ${res.recommendation.seats.map((s) => s.seatId).join(', ')}`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setAiPicking(false);
    }
  };

  const handlePay = async (e) => {
    e.preventDefault();
    if (seatQuota.remaining === 0) {
      toast('Seat limit reached: maximum 4 seats/passes allowed per user per event.', 'error');
      return;
    }
    if (isSeatCheckout && selectedSeats.length === 0) {
      toast('Please select at least 1 seat from the venue map.', 'error');
      return;
    }
    if (isSeatCheckout && selectedSeats.length > seatQuota.remaining) {
      toast(`You can select at most ${seatQuota.remaining} more seat(s) for this event.`, 'error');
      return;
    }
    const missingGuestIdx = guestForms.findIndex((g) => !g.fullName?.trim() || !g.phone?.trim());
    if (missingGuestIdx !== -1) {
      toast(`Please enter Full Name and Phone Number for Attendee ${missingGuestIdx + 1}.`, 'error');
      return;
    }
    setProcessing(true);
    try {
      const res = await apiRequest('/payments/create-order', {
        method: 'POST',
        body: {
          eventId: event._id,
          tierId: activeTier?._id,
          quantity: isSeatCheckout ? selectedSeats.length : quantity,
          selectedSeats: isSeatCheckout ? selectedSeats.map((s) => s.seatId) : [],
          attendeeDetails: guestForms,
          promoCode: matchedPromo ? matchedPromo.code : '',
          paymentMethod: 'razorpay',
          payerName: payerName || user?.name,
          payerEmail: user?.email
        }
      });
      setPendingOrder(res);
    } catch (err) {
      toast(err.message, 'error');
      if (String(err.message || '').toLowerCase().includes('reserved by another guest')) {
        setSelectedSeats([]);
      }
      loadEvent();
    } finally {
      setProcessing(false);
    }
  };

  if (user?.role === 'vendor') {
    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <GlassCard className="p-8 text-center space-y-4">
          <StatusBadge color="amber">Vendor Account Restriction</StatusBadge>
          <h1 className="text-2xl font-bold text-[#18181B] font-display">Ticket Booking Disabled for Vendor Accounts</h1>
          <p className="text-sm text-[#71717A]">
            Vendor accounts manage event work orders, exhibition contracts, and RFP proposals rather than attendee ticket purchases. Sign in with an Attendee account to book passes.
          </p>
          <div className="pt-2">
            <Link to="/dashboard">
              <NeonButton variant="primary">Back to Vendor Console</NeonButton>
            </Link>
          </div>
        </GlassCard>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-4 py-12">
        <div className="bg-white border border-[#E4E4E7] rounded-2xl h-96 animate-pulse" />
      </div>
    );
  }
  if (!event) return null;

  const lifecycle = getEventLifecycle(event);
  if (!receipt && !lifecycle.canRegister) {
    return (
      <div className="max-w-xl mx-auto px-4 py-12 sm:py-16">
        <GlassCard className="p-6 sm:p-8 text-center space-y-4">
          <StatusBadge color={lifecycle.isLive ? 'rose' : 'slate'}>
            {lifecycle.isLive ? 'Event Started • Registration Closed' : lifecycle.phase === 'cancelled' ? 'Cancelled' : 'Registration Closed'}
          </StatusBadge>
          <h1 className="text-xl sm:text-2xl font-bold text-[#18181B] font-display">{event.title}</h1>
          <p className="text-sm text-[#71717A]">
            {lifecycle.registrationClosedReason || 'New registrations are no longer accepted for this event.'}
          </p>
          <div className="pt-2 flex flex-wrap justify-center gap-3">
            <Link to={`/events/${event._id}`}>
              <NeonButton variant="emerald">View Event Details</NeonButton>
            </Link>
            <Link to="/explore">
              <NeonButton variant="glass">Browse Upcoming Events</NeonButton>
            </Link>
          </div>
        </GlassCard>
      </div>
    );
  }

  if (receipt) {
    const { payment, ticket } = receipt;
    return (
      <div className="max-w-3xl mx-auto px-4 py-10 space-y-6">
        <GlassCard className="p-6 sm:p-8 border-[#A7F3D0] space-y-6">
          <div className="text-center space-y-2">
            <div className="w-14 h-14 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-8 h-8 text-[#065F46]" />
            </div>
            <StatusBadge color="emerald">Registration Confirmed • {payment.transactionId}</StatusBadge>
            <h1 className="text-2xl sm:text-3xl font-bold text-[#18181B] font-display pt-1">Registration Confirmation &amp; Receipt</h1>
            <p className="text-sm text-[#71717A]">{event.title}</p>
          </div>

          <div className="p-6 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] flex flex-col sm:flex-row items-center justify-between gap-6">
            <div className="space-y-2.5 text-sm flex-1 w-full">
              <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-2">
                <span className="text-xs font-mono uppercase text-[#71717A]">Delegate</span>
                <span className="font-bold text-[#18181B]">{payment.payerName || user?.name}</span>
              </div>
              <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-2">
                <span className="text-xs font-mono uppercase text-[#71717A]">Pass Code</span>
                <span className="font-mono font-bold text-[#065F46]">{ticket.ticketCode}</span>
              </div>
              <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-2">
                <span className="text-xs font-mono uppercase text-[#71717A]">Category</span>
                <span className="font-semibold text-[#18181B]">{ticket.tierName}</span>
              </div>
              {ticket.seats?.length > 0 && (
                <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-2">
                  <span className="text-xs font-mono uppercase text-[#71717A]">Reserved Seats</span>
                  <span className="font-mono font-bold text-[#065F46]">{ticket.seats.join(', ')}</span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono uppercase text-[#71717A]">Total Paid</span>
                <span className="font-mono font-bold text-[#065F46] text-lg">{formatINR(payment.totalAmount)}</span>
              </div>
            </div>

            <div className="p-4 rounded-2xl qr-surface bg-white border border-[#E4E4E7] shrink-0">
              <QRCodeSVG value={ticket.qrPayload || ticket.ticketCode} size={146} bgColor="#FFFFFF" fgColor="#18181B" />
            </div>
          </div>

          <div className="flex flex-wrap justify-center gap-3 no-print">
            <NeonButton variant="cyan" onClick={() => downloadTicketPDF({ ...ticket, event }, user)}>
              <Download className="w-4 h-4" /> Download QR E-Ticket PDF
            </NeonButton>
            <NeonButton variant="glass" onClick={() => downloadTaxInvoicePDF({ ...payment, event }, user)}>
              <Download className="w-4 h-4" /> Download Tax Invoice PDF
            </NeonButton>
            <NeonButton variant="glass" onClick={() => window.print()}>
              <Printer className="w-4 h-4" /> Print
            </NeonButton>
            <Link to="/dashboard">
              <NeonButton variant="glass"><Ticket className="w-4 h-4" /> My Registrations</NeonButton>
            </Link>
          </div>
        </GlassCard>
      </div>
    );
  }

  const mins = String(Math.floor(holdSeconds / 60)).padStart(2, '0');
  const secs = String(holdSeconds % 60).padStart(2, '0');

  return (
    <div className="max-w-[1400px] mx-auto px-3 sm:px-6 py-4 sm:py-8 space-y-4 sm:space-y-6">
      <div className="bg-white border border-[#E4E4E7] rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 sm:gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Link to={`/events/${event._id}`} className="p-2.5 rounded-xl bg-[#FAF9F6] hover:bg-[#F4F4F5] border border-[#E4E4E7] text-[#18181B] shrink-0">
            <ArrowLeft className="w-4 h-4" />
          </Link>
          {event.coverImage && (
            <img src={event.coverImage} alt={event.title} className="hidden sm:block w-16 h-12 rounded-xl object-cover border border-[#E4E4E7] shrink-0" />
          )}
          <div className="min-w-0">
            <StatusBadge color="emerald">Event Registration • Max 4 Slots Per User</StatusBadge>
            <h1 className="text-base sm:text-2xl font-bold text-[#18181B] font-display mt-1 leading-snug">{event.title}</h1>
          </div>
        </div>

        {event.seatMap?.enabled && (
          <div className="grid grid-cols-2 sm:flex p-1 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] w-full sm:w-auto shrink-0">
            <button
              type="button"
              onClick={() => setBookingMode('seats')}
              className={`px-3.5 py-2 sm:py-1.5 rounded-lg text-xs font-semibold cursor-pointer flex items-center justify-center gap-1.5 ${
                bookingMode === 'seats' ? 'bg-[#065F46] text-white' : 'text-[#71717A]'
              }`}
            >
              <Armchair className="w-3.5 h-3.5" /> Venue Seats
            </button>
            <button
              type="button"
              onClick={() => setBookingMode('tier')}
              className={`px-3.5 py-2 sm:py-1.5 rounded-lg text-xs font-semibold cursor-pointer text-center ${
                bookingMode === 'tier' ? 'bg-[#065F46] text-white' : 'text-[#71717A]'
              }`}
            >
              General / Stream
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
        <GlassCard className="lg:col-span-7 p-4 sm:p-6 space-y-5">
          {isSeatCheckout ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
                  <Armchair className="w-5 h-5 text-[#065F46]" /> Venue Seating Map
                </h2>
                {selectedSeats.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FFFBEB] border border-[#FDE68A] text-xs font-mono text-[#B45309]">
                    <Clock className="w-3.5 h-3.5" /> Hold {mins}:{secs}
                  </span>
                )}
              </div>
              <SeatMapPicker
                seatMap={event.seatMap}
                selectedSeats={selectedSeats.map((s) => s.seatId)}
                userBookedSeats={seatQuota.bookedSeats}
                maxSelectable={seatQuota.remaining}
                maxPerUser={seatQuota.maxPerUser}
                onToggleSeat={toggleSeat}
                onAIPickSeats={handleAIPickSeats}
                aiPicking={aiPicking}
                aiReason={aiReason}
              />
            </>
          ) : (
            <div className="space-y-4">
              <h2 className="text-lg font-bold text-[#18181B] font-display">Select Pass Category &amp; Quantity</h2>
              <div className="space-y-3">
                {(event.ticketTiers || []).map((tier) => {
                  const remaining = Math.max(0, tier.capacity - tier.sold);
                  const selected = activeTier?._id === tier._id;
                  return (
                    <div
                      key={tier._id}
                      onClick={() => remaining > 0 && setSelectedTierId(tier._id)}
                      className={`p-4 rounded-xl border cursor-pointer transition-colors ${
                        selected ? 'bg-[#ECFDF5] border-[#065F46]' : 'bg-[#FAF9F6] border-[#E4E4E7] hover:border-[#065F46]'
                      }`}
                    >
                      <div className="flex justify-between font-bold text-[#18181B]">
                        <span>{tier.name}</span>
                        <span className="font-mono text-[#065F46]">{tier.price === 0 ? 'Free' : formatINR(tier.price)}</span>
                      </div>
                      <p className="text-xs text-[#71717A] mt-1">{tier.description} • {remaining} remaining</p>
                    </div>
                  );
                })}
              </div>
              <div>
                <label className="text-xs font-semibold text-[#18181B] block mb-1.5">
                  Pass Quantity (Max 4 / user • {seatQuota.remaining} remaining)
                </label>
                {seatQuota.remaining === 0 ? (
                  <div className="p-3 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#B45309] font-medium">
                    You already hold 4 passes/seats for this event. Cancel an existing ticket in your Wallet to change passes.
                  </div>
                ) : (
                  <select
                    value={quantity}
                    onChange={(e) => setQuantity(Number(e.target.value))}
                    className="glass-input w-full rounded-xl px-4 py-2.5 text-sm font-mono"
                  >
                    {[1, 2, 3, 4].filter((n) => n <= seatQuota.remaining).map((n) => (
                      <option key={n} value={n}>{n} Pass{n > 1 ? 'es' : ''}</option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          )}

          {/* Per-Seat / Per-Pass Attendee Details Collection */}
          {guestForms.length > 0 && seatQuota.remaining > 0 && (
            <div className="pt-5 border-t border-[#E4E4E7] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-[#18181B] font-display flex items-center gap-2">
                    <Users className="w-4 h-4 text-[#065F46]" /> Attendee Details for Selected {isSeatCheckout ? 'Seats' : 'Passes'}
                  </h3>
                  <p className="text-xs text-[#71717A]">
                    Shared with the Organizer &amp; Event Vendors for catering, welcome kit sizing, badges &amp; accessibility arrangements.
                  </p>
                </div>
                <StatusBadge color="emerald">{guestForms.length} Attendee{guestForms.length > 1 ? 's' : ''}</StatusBadge>
              </div>

              <div className="space-y-4">
                {guestForms.map((guest, idx) => (
                  <div key={idx} className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[#18181B]">
                        Attendee {idx + 1} {guest.seat ? `— ${guest.seat}` : ''}
                      </span>
                      <StatusBadge color="slate">{guest.seat || `Pass ${idx + 1}`}</StatusBadge>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                      <div>
                        <label className="font-semibold text-[#18181B] block mb-1">Full Name *</label>
                        <input
                          required
                          value={guest.fullName}
                          onChange={(e) => updateGuestField(idx, 'fullName', e.target.value)}
                          placeholder="Full Name"
                          className="glass-input w-full rounded-xl px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label className="font-semibold text-[#18181B] block mb-1">Phone Number *</label>
                        <input
                          required
                          value={guest.phone}
                          onChange={(e) => updateGuestField(idx, 'phone', e.target.value)}
                          placeholder="+91 98200 11223"
                          className="glass-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="font-semibold text-[#18181B] block mb-1">Email</label>
                        <input
                          type="email"
                          value={guest.email}
                          onChange={(e) => updateGuestField(idx, 'email', e.target.value)}
                          placeholder="guest@company.in"
                          className="glass-input w-full rounded-xl px-3 py-2 text-xs"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                      <div>
                        <label className="font-semibold text-[#18181B] block mb-1">Meal Preference</label>
                        <select
                          value={guest.dietaryPreference}
                          onChange={(e) => updateGuestField(idx, 'dietaryPreference', e.target.value)}
                          className="glass-input w-full rounded-xl px-2.5 py-2 text-xs"
                        >
                          {['Veg', 'Non-Veg', 'Jain', 'Vegan', 'None'].map((d) => (
                            <option key={d} value={d}>{d}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="font-semibold text-[#18181B] block mb-1">Kit / T-Shirt Size</label>
                        <select
                          value={guest.kitSize}
                          onChange={(e) => updateGuestField(idx, 'kitSize', e.target.value)}
                          className="glass-input w-full rounded-xl px-2.5 py-2 text-xs font-mono"
                        >
                          {['XS', 'S', 'M', 'L', 'XL', 'XXL'].map((sz) => (
                            <option key={sz} value={sz}>{sz}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="font-semibold text-[#18181B] block mb-1">Age Group</label>
                        <select
                          value={guest.ageGroup}
                          onChange={(e) => updateGuestField(idx, 'ageGroup', e.target.value)}
                          className="glass-input w-full rounded-xl px-2.5 py-2 text-xs"
                        >
                          {['Under 18', '18-25', '26-35', '36-50', '50+'].map((ag) => (
                            <option key={ag} value={ag}>{ag}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="font-semibold text-[#18181B] block mb-1">Accessibility</label>
                        <select
                          value={guest.accessibilityNeeds}
                          onChange={(e) => updateGuestField(idx, 'accessibilityNeeds', e.target.value)}
                          className="glass-input w-full rounded-xl px-2.5 py-2 text-xs"
                        >
                          {['None', 'Wheelchair Access', 'Front-Row Audio/Sign', 'Medical Assistance'].map((acc) => (
                            <option key={acc} value={acc}>{acc}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="text-xs font-semibold text-[#18181B] block mb-1">Organization / Designation (Optional — for Delegate Badge)</label>
                      <input
                        value={guest.organizationOrRole}
                        onChange={(e) => updateGuestField(idx, 'organizationOrRole', e.target.value)}
                        placeholder="e.g. Principal Engineer, FinStack Bengaluru"
                        className="glass-input w-full rounded-xl px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </GlassCard>

        <GlassCard className="lg:col-span-5 p-6 space-y-5 lg:sticky lg:top-24">
          <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
            <Receipt className="w-5 h-5 text-[#065F46]" /> Order &amp; Payment Summary
          </h2>

          {isSeatCheckout && (
            <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#71717A]">Selected Seats</p>
              {selectedSeats.length === 0 ? (
                <p className="text-xs text-[#71717A]">Tap seats on the map or use Best Sightline.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {selectedSeats.map((s) => (
                    <span
                      key={s.seatId}
                      onClick={() => toggleSeat(s)}
                      className="px-2.5 py-1 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] text-xs font-mono text-[#065F46] cursor-pointer font-semibold"
                    >
                      {s.seatId} ({formatINR(s.price)}) ×
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="space-y-3">
            <label className="text-xs font-semibold text-[#18181B] block">
              Coupon Code
            </label>

            <div className="flex gap-2">
              <div className="relative flex-1">
                <Tag className="w-4 h-4 text-[#71717A] absolute left-3.5 top-3" />
                <input
                  value={promoCode}
                  onChange={(e) => {
                    const nextVal = e.target.value.toUpperCase();
                    setPromoCode(nextVal);
                    if (verifiedPromo && nextVal.trim() !== verifiedPromo.code.toUpperCase()) {
                      setVerifiedPromo(null);
                    }
                  }}
                  placeholder="Enter coupon code (e.g. INDIA20)"
                  className="glass-input w-full rounded-xl pl-10 pr-4 py-2.5 text-sm uppercase font-mono"
                />
              </div>
              {matchedPromo ? (
                <NeonButton
                  type="button"
                  variant="crimson"
                  size="md"
                  onClick={handleRemovePromo}
                >
                  <X className="w-3.5 h-3.5" /> Remove
                </NeonButton>
              ) : (
                <NeonButton
                  type="button"
                  variant="emerald"
                  size="md"
                  disabled={validatingPromo || !promoCode.trim()}
                  onClick={() => handleApplyPromo()}
                >
                  {validatingPromo ? 'Checking...' : 'Apply'}
                </NeonButton>
              )}
            </div>

            {matchedPromo && (
              <div className="px-3.5 py-2 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] flex items-center gap-2 text-xs text-[#065F46]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  <strong className="font-mono">{matchedPromo.code}</strong> applied •{' '}
                  {discountAmount > 0
                    ? `You save ${formatINR(discountAmount)} (${formatCouponBadge(matchedPromo)})`
                    : Number(matchedPromo.minBookingAmount || 0) > subtotal
                    ? `Min booking ${formatINR(matchedPromo.minBookingAmount)} required`
                    : `${formatCouponBadge(matchedPromo)} active on booking`}
                </span>
              </div>
            )}

            {availablePromos.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
                  {availablePromos.map((offer) => {
                    const isApplied = matchedPromo?.code?.toUpperCase() === offer.code.toUpperCase();
                    const isUsed = Boolean(offer.alreadyUsed);
                    const estSavings = computeClientCouponDiscount(offer, subtotal);
                    const meetsMin = !offer.minBookingAmount || subtotal >= Number(offer.minBookingAmount);
                    return (
                      <div
                        key={offer.code}
                        className={`p-3 rounded-xl border border-dashed transition flex items-center justify-between gap-3 ${
                          isApplied
                            ? 'bg-[#ECFDF5] border-[#065F46]'
                            : isUsed
                            ? 'bg-[#F4F4F5] border-[#D4D4D8] opacity-75'
                            : 'bg-[#FAF9F6] border-[#CBD5E1] hover:border-[#065F46]'
                        }`}
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2 py-0.5 rounded-md bg-[#065F46] text-white text-[10px] font-bold font-mono tracking-wider">
                              {formatCouponBadge(offer)}
                            </span>
                            <span className="font-mono font-bold text-xs text-[#18181B] tracking-wide">
                              {offer.code}
                            </span>
                            {offer.title && (
                              <span className="text-[11px] font-semibold text-[#18181B] truncate">
                                • {offer.title}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#71717A] leading-snug">
                            {offer.description || `Instant ${formatCouponBadge(offer)} savings on this event`}
                            {subtotal > 0 && !isUsed && meetsMin && estSavings > 0 && (
                              <span className="text-[#065F46] font-semibold"> • Save {formatINR(estSavings)}</span>
                            )}
                          </p>
                          <p className="text-[10px] font-mono text-[#71717A]">
                            {Math.max(0, (offer.maxUses || 100) - (offer.usedCount || 0))} left
                            {Number(offer.minBookingAmount || 0) > 0 ? ` • Min ${formatINR(offer.minBookingAmount)}` : ''}
                            {Number(offer.maxDiscountAmount || 0) > 0 ? ` • Max ${formatINR(offer.maxDiscountAmount)}` : ''}
                          </p>
                        </div>

                        <div className="shrink-0">
                          {isUsed ? (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-white border border-[#E4E4E7] text-[11px] font-semibold text-[#71717A]">
                              Redeemed
                            </span>
                          ) : isApplied ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-[#A7F3D0] text-[11px] font-semibold text-[#065F46]">
                              <CheckCircle2 className="w-3 h-3" /> Applied
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={validatingPromo}
                              onClick={() => handleApplyPromo(offer.code)}
                              className="px-3 py-1.5 rounded-lg bg-[#065F46] hover:bg-[#047857] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                            >
                              Apply
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-2 text-xs font-mono tabular-nums">
            <div className="flex justify-between text-[#18181B]">
              <span>Subtotal ({isSeatCheckout ? `${selectedSeats.length} seats` : `${quantity}x ${activeTier?.name}`})</span>
              <span>{formatINR(subtotal)}</span>
            </div>
            {discountAmount > 0 && matchedPromo && (
              <div className="flex justify-between text-[#065F46]">
                <span>Promo Discount ({matchedPromo.code} • {formatCouponBadge(matchedPromo)})</span>
                <span>-{formatINR(discountAmount)}</span>
              </div>
            )}
            <div className="flex justify-between text-[#71717A]">
              <span>Booking Fee (3%)</span>
              <span>{formatINR(platformFee)}</span>
            </div>
            <div className="flex justify-between text-[#71717A]">
              <span>Taxes (18%)</span>
              <span>{formatINR(taxAmount)}</span>
            </div>
            <div className="flex justify-between text-base font-bold text-[#18181B] pt-2 border-t border-[#E4E4E7]">
              <span>Total Payable (INR)</span>
              <span className="text-[#065F46] text-lg">{formatINR(grandTotal)}</span>
            </div>
          </div>

          <form onSubmit={handlePay} className="space-y-4">
            <div className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#18181B]">Secure Online Payment</span>
                <StatusBadge color="emerald">256-Bit Encrypted</StatusBadge>
              </div>
              <p className="text-[11px] text-[#71717A]">
                UPI, Cards, Netbanking, and Wallets open directly in a verified payment window.
              </p>
              <div>
                <label className="text-xs font-semibold text-[#18181B] block mb-1">Delegate Full Name</label>
                <input
                  required
                  value={payerName}
                  onChange={(e) => setPayerName(e.target.value)}
                  placeholder="Full name for pass & receipt"
                  className="glass-input w-full rounded-xl px-3.5 py-2 text-sm"
                />
              </div>
            </div>

            <NeonButton
              type="submit"
              variant="emerald"
              size="lg"
              className="w-full"
              disabled={processing || seatQuota.remaining === 0}
            >
              <ShieldCheck className="w-4 h-4" />
              {seatQuota.remaining === 0
                ? 'Maximum 4 Slots Reached for This Event'
                : processing
                ? 'Holding Slots & Preparing Registration...'
                : grandTotal === 0
                ? 'Complete Free Registration'
                : `Complete Registration • ${formatINR(grandTotal)}`}
            </NeonButton>
          </form>
        </GlassCard>
      </div>

      <PaymentGatewayModal
        open={!!pendingOrder}
        order={pendingOrder}
        paymentMethod="razorpay"
        payer={{ name: payerName || user?.name, email: user?.email, contact: user?.phone }}
        onSuccess={(verified) => {
          setPendingOrder(null);
          setReceipt(verified);
          toast(`Payment ${verified.payment.transactionId} settled!`, 'success');
        }}
        onCancel={() => {
          setPendingOrder(null);
          toast('Payment authorization cancelled. Held seats released.', 'info');
          loadEvent();
        }}
      />
    </div>
  );
}
