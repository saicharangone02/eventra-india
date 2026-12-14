import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import {
  Camera, CameraOff, Upload, ShieldCheck, ShieldAlert, CheckCircle2,
  ScanLine, UserCheck, Armchair, RotateCcw
} from 'lucide-react';
import { apiRequest } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import { NeonButton, StatusBadge } from '../ui/GlassUI.jsx';

export function CameraQRScanner({ eventId, gateName = 'Main Gate', onCheckedIn }) {
  const { toast } = useToast();
  const scannerRef = useRef(null);
  const fileInputRef = useRef(null);
  const regionId = useRef(`qr-reader-${Math.random().toString(36).slice(2, 7)}`).current;

  // Synchronous locks and latest-value refs prevent 10fps camera frames and stale closures
  // from firing multiple overlapping API requests or duplicate toast notifications.
  const verifyingRef = useRef(false);
  const admittingRef = useRef(false);
  const lastCameraScanRef = useRef('');
  const autoAdmitRef = useRef(false);
  const eventIdRef = useRef(eventId);
  const gateNameRef = useRef(gateName);
  const onCheckedInRef = useRef(onCheckedIn);
  const verifyPayloadRef = useRef(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [autoAdmit, setAutoAdmit] = useState(false);
  const [manualInput, setManualInput] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [admitting, setAdmitting] = useState(false);
  const [verification, setVerification] = useState(null);
  const [lastScannedRaw, setLastScannedRaw] = useState('');

  autoAdmitRef.current = autoAdmit;
  eventIdRef.current = eventId;
  gateNameRef.current = gateName;
  onCheckedInRef.current = onCheckedIn;

  const stopCamera = async () => {
    try {
      if (scannerRef.current && scannerRef.current.isScanning) {
        await scannerRef.current.stop();
      }
      scannerRef.current?.clear();
    } catch {
      // ignore
    } finally {
      lastCameraScanRef.current = '';
      setCameraActive(false);
    }
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  const admitTicket = async (overrideRaw) => {
    const raw = (overrideRaw || lastScannedRaw || verification?.ticket?.ticketCode || '').trim();
    if (!raw || admittingRef.current) return;
    admittingRef.current = true;
    setAdmitting(true);
    try {
      const res = await apiRequest('/tickets/check-in', {
        method: 'POST',
        body: { codeOrPayload: raw, eventId: eventIdRef.current || undefined, gateName: gateNameRef.current }
      });
      toast(res.message, res.alreadyCheckedIn ? 'info' : 'success');
      setVerification((prev) =>
        prev
          ? { ...prev, valid: false, alreadyCheckedIn: true, reason: res.message, ticket: res.ticket }
          : null
      );
      setManualInput('');
      onCheckedInRef.current?.(res);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      admittingRef.current = false;
      setAdmitting(false);
    }
  };

  const verifyPayload = async (rawData, { source = 'manual' } = {}) => {
    const clean = String(rawData || '').trim();
    if (!clean) return;
    if (verifyingRef.current || admittingRef.current) return;
    if (source === 'camera' && clean === lastCameraScanRef.current) return;

    verifyingRef.current = true;
    if (source === 'camera') {
      lastCameraScanRef.current = clean;
    }
    setLastScannedRaw(clean);
    setVerifying(true);
    try {
      const res = await apiRequest('/tickets/verify-qr', {
        method: 'POST',
        body: { codeOrPayload: clean, eventId: eventIdRef.current || undefined }
      });
      setVerification(res);

      if (res.valid && autoAdmitRef.current) {
        await admitTicket(clean);
      } else if (!res.valid && !res.alreadyCheckedIn) {
        toast(res.reason || 'Invalid QR pass', 'error');
      } else if (res.alreadyCheckedIn) {
        toast(res.reason, 'info');
      } else {
        toast('Cryptographic QR pass verified!', 'success');
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      verifyingRef.current = false;
      setVerifying(false);
    }
  };

  verifyPayloadRef.current = verifyPayload;

  const startCamera = async () => {
    if (cameraActive) return;
    try {
      const html5Qr = new Html5Qrcode(regionId);
      scannerRef.current = html5Qr;
      lastCameraScanRef.current = '';
      setCameraActive(true);
      await html5Qr.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 230, height: 230 } },
        (decodedText) => {
          if (decodedText) {
            verifyPayloadRef.current?.(decodedText, { source: 'camera' });
          }
        },
        () => {}
      );
    } catch (err) {
      setCameraActive(false);
      toast(`Camera unavailable (${err?.message || 'permission denied'}). Upload a QR pass image or enter code.`, 'info');
    }
  };

  const handleImageScan = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const html5Qr = new Html5Qrcode(regionId);
      const decodedText = await html5Qr.scanFile(file, true);
      html5Qr.clear();
      await verifyPayload(decodedText, { source: 'file' });
    } catch {
      toast('Could not decode a valid QR code from that image.', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleResetScan = () => {
    lastCameraScanRef.current = '';
    setLastScannedRaw('');
    setVerification(null);
    setManualInput('');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {!cameraActive ? (
            <NeonButton variant="cyan" size="sm" onClick={startCamera}>
              <Camera className="w-4 h-4" /> Start Live Camera Scanner
            </NeonButton>
          ) : (
            <NeonButton variant="rose" size="sm" onClick={stopCamera}>
              <CameraOff className="w-4 h-4" /> Stop Camera
            </NeonButton>
          )}

          <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleImageScan} />
          <NeonButton variant="glass" size="sm" onClick={() => fileInputRef.current?.click()} disabled={verifying}>
            <Upload className="w-4 h-4" /> Scan QR Image
          </NeonButton>

          {(verification || lastScannedRaw) && (
            <NeonButton variant="glass" size="sm" onClick={handleResetScan}>
              <RotateCcw className="w-3.5 h-3.5" /> Scan Next Pass
            </NeonButton>
          )}
        </div>

        <label className="flex items-center gap-2 text-xs text-[#71717A] cursor-pointer">
          <input
            type="checkbox"
            checked={autoAdmit}
            onChange={(e) => setAutoAdmit(e.target.checked)}
            className="w-4 h-4 accent-[#065F46]"
          />
          Auto-Admit Valid Scans
        </label>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-6 space-y-3">
          <div className="rounded-2xl overflow-hidden bg-[#FAF9F6] border border-[#E4E4E7] min-h-[240px] flex flex-col items-center justify-center relative">
            <div id={regionId} className="w-full" />
            {!cameraActive && (
              <div className="p-6 text-center space-y-2 pointer-events-none">
                <ScanLine className="w-10 h-10 text-[#065F46] mx-auto opacity-80" />
                <p className="text-sm font-semibold text-[#18181B]">Camera Gate Scanner Ready</p>
                <p className="text-xs text-[#71717A] max-w-xs">
                  Click &quot;Start Live Camera Scanner&quot; to read delegate QR passes, or upload a QR pass image.
                </p>
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              verifyPayload(manualInput, { source: 'manual' });
            }}
            className="flex gap-2"
          >
            <input
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder="Scanner wedge / Ticket code (e.g. AETH-XXXX-XXXX)..."
              className="glass-input flex-1 rounded-xl px-3.5 py-2.5 text-xs font-mono"
            />
            <NeonButton type="submit" variant="glass" size="sm" disabled={verifying}>
              {verifying ? 'Verifying...' : 'Verify'}
            </NeonButton>
          </form>
        </div>

        <div className="lg:col-span-6">
          {!verification ? (
            <div className="p-8 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] text-center space-y-2 h-full flex flex-col justify-center min-h-[240px]">
              <ShieldCheck className="w-9 h-9 text-[#71717A] mx-auto" />
              <p className="text-sm font-semibold text-[#18181B]">Awaiting Scan</p>
              <p className="text-xs text-[#71717A]">
                Each scanned QR pass undergoes HMAC-SHA256 signature verification, event matching, and duplicate entry checks.
              </p>
            </div>
          ) : (
            <div
              className={`p-5 rounded-2xl border space-y-4 ${
                verification.valid
                  ? 'bg-[#ECFDF5] border-[#A7F3D0]'
                  : verification.alreadyCheckedIn
                  ? 'bg-[#FFFBEB] border-[#FDE68A]'
                  : 'bg-[#FFF1F2] border-[#FECDD3]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  {verification.valid ? (
                    <ShieldCheck className="w-6 h-6 text-[#065F46]" />
                  ) : (
                    <ShieldAlert className={`w-6 h-6 ${verification.alreadyCheckedIn ? 'text-[#B45309]' : 'text-[#E11D48]'}`} />
                  )}
                  <div>
                    <p className="font-bold text-[#18181B] text-base">
                      {verification.valid
                        ? 'Valid Entry Credential'
                        : verification.alreadyCheckedIn
                        ? 'Already Admitted'
                        : 'Entry Denied'}
                    </p>
                    <p className="text-xs text-[#71717A]">{verification.reason}</p>
                  </div>
                </div>
                <StatusBadge color={verification.verifiedSignature ? 'emerald' : 'amber'}>
                  {verification.verifiedSignature ? 'HMAC Signed' : 'Code Lookup'}
                </StatusBadge>
              </div>

              {verification.ticket && (
                <div className="p-3.5 rounded-xl bg-white border border-[#E4E4E7] space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-[#71717A]">Delegate</span>
                    <span className="font-bold text-[#18181B]">{verification.ticket.attendee?.name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#71717A]">Email</span>
                    <span className="text-[#18181B]">{verification.ticket.attendee?.email}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#71717A]">Pass Tier</span>
                    <span className="text-[#065F46] font-semibold">
                      {verification.ticket.tierName} (Qty {verification.ticket.quantity})
                    </span>
                  </div>
                  {verification.ticket.seats?.length > 0 && (
                    <div className="flex justify-between">
                      <span className="text-[#71717A] flex items-center gap-1"><Armchair className="w-3.5 h-3.5" /> Seats</span>
                      <span className="font-mono font-bold text-[#065F46]">{verification.ticket.seats.join(', ')}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-[#71717A]">Pass Code</span>
                    <span className="font-mono text-[#18181B]">{verification.ticket.ticketCode}</span>
                  </div>
                </div>
              )}

              {verification.valid && (
                <NeonButton
                  variant="emerald"
                  size="md"
                  className="w-full"
                  disabled={admitting}
                  onClick={() => admitTicket()}
                >
                  <UserCheck className="w-4 h-4" />
                  {admitting ? 'Recording Entry...' : `Admit Delegate (${gateName})`}
                </NeonButton>
              )}
              {verification.alreadyCheckedIn && (
                <div className="flex items-center gap-2 text-xs text-[#B45309] font-semibold">
                  <CheckCircle2 className="w-4 h-4" /> Check-in recorded at {verification.ticket?.checkInGate || 'Gate'}.
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
