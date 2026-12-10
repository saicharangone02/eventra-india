import React, { useState, useEffect } from 'react';
import { Sparkles, Lock, ZoomIn, ZoomOut, RotateCcw, Wand2, Check } from 'lucide-react';
import { formatINR } from '../../utils/format.js';

const SECTION_STYLES = {
  amber: {
    avail: 'bg-[#FFFBEB] border-[#FCD34D] text-[#B45309] hover:bg-[#FEF3C7]',
    badge: 'text-[#B45309] border-[#FDE68A] bg-[#FFFBEB]'
  },
  cyan: {
    avail: 'bg-[#ECFDF5] border-[#6EE7B7] text-[#065F46] hover:bg-[#D1FAE5]',
    badge: 'text-[#065F46] border-[#A7F3D0] bg-[#ECFDF5]'
  },
  violet: {
    avail: 'bg-[#FAF9F6] border-[#D4D4D8] text-[#18181B] hover:bg-[#F4F4F5]',
    badge: 'text-[#18181B] border-[#E4E4E7] bg-[#F4F4F5]'
  },
  emerald: {
    avail: 'bg-[#ECFDF5] border-[#6EE7B7] text-[#065F46] hover:bg-[#D1FAE5]',
    badge: 'text-[#065F46] border-[#A7F3D0] bg-[#ECFDF5]'
  },
  rose: {
    avail: 'bg-[#FFF1F2] border-[#FDA4AF] text-[#E11D48] hover:bg-[#FFE4E6]',
    badge: 'text-[#E11D48] border-[#FECDD3] bg-[#FFF1F2]'
  }
};

export function SeatMapPicker({
  seatMap,
  selectedSeats = [],
  userBookedSeats = [],
  maxSelectable = 4,
  maxPerUser = 4,
  onToggleSeat,
  onAIPickSeats,
  aiPicking = false,
  aiReason = ''
}) {
  const [zoom, setZoom] = useState(1);
  const effectiveMax = Math.max(0, Math.min(maxPerUser, maxSelectable));
  const [pickCount, setPickCount] = useState(Math.min(2, Math.max(1, effectiveMax)));

  useEffect(() => {
    if (effectiveMax > 0 && pickCount > effectiveMax) {
      setPickCount(effectiveMax);
    }
  }, [effectiveMax, pickCount]);

  if (!seatMap?.enabled || !seatMap.sections?.length) return null;

  const bookedSet = new Set((seatMap.bookedSeats || []).map((s) => s.toUpperCase()));
  const mySeatSet = new Set((userBookedSeats || []).map((s) => s.toUpperCase()));
  const selectedSet = new Set(selectedSeats.map((s) => s.toUpperCase()));
  const remainingSelection = Math.max(0, effectiveMax - selectedSeats.length);
  const ownedCount = Math.max(0, maxPerUser - effectiveMax);
  const allowedPickOptions = [1, 2, 3, 4].filter((n) => n <= effectiveMax);

  return (
    <div className="space-y-4">
      {/* User Seat Quota Bar */}
      <div className="px-3.5 py-2.5 rounded-xl bg-white border border-[#E4E4E7] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-bold text-[#18181B]">
            Limit: {maxPerUser} Seats / User
          </span>
          {ownedCount > 0 && (
            <span className="font-mono px-2 py-0.5 rounded-md bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46]">
              Owned: {ownedCount}
            </span>
          )}
          <span className="font-mono text-[#71717A]">
            Selected: <strong className="text-[#18181B]">{selectedSeats.length}</strong> / {effectiveMax}
          </span>
        </div>
        <span
          className={`font-mono font-semibold ${
            remainingSelection === 0 ? 'text-[#B45309]' : 'text-[#065F46]'
          }`}
        >
          {effectiveMax === 0
            ? 'Quota Reached (4/4)'
            : `${remainingSelection} seat${remainingSelection === 1 ? '' : 's'} remaining`}
        </span>
      </div>

      <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] flex flex-wrap items-center justify-between gap-3">
        {onAIPickSeats && (
          <div className="flex flex-wrap items-center gap-2">
            {allowedPickOptions.length > 0 ? (
              <>
                <select
                  value={pickCount}
                  onChange={(e) => setPickCount(Number(e.target.value))}
                  className="glass-input rounded-lg px-2.5 py-1.5 text-xs font-mono"
                >
                  {allowedPickOptions.map((n) => (
                    <option key={n} value={n}>{n} Seat{n > 1 ? 's' : ''}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={aiPicking}
                  onClick={() => onAIPickSeats(pickCount, 'sightline')}
                  className="px-3 py-1.5 rounded-lg bg-[#065F46] hover:bg-[#047857] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  {aiPicking ? 'Scanning...' : 'Best Sightline'}
                </button>
                <button
                  type="button"
                  disabled={aiPicking}
                  onClick={() => onAIPickSeats(pickCount, 'value')}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-[#FAF9F6] border border-[#E4E4E7] text-xs font-semibold text-[#18181B] cursor-pointer disabled:opacity-50"
                >
                  Best Value
                </button>
              </>
            ) : (
              <span className="text-xs font-medium text-[#B45309]">
                You already hold the maximum 4 seats for this event.
              </span>
            )}
          </div>
        )}

        <div className="flex items-center gap-1.5 ml-auto">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.85, Number((z - 0.1).toFixed(2))))}
            className="p-1.5 rounded-lg bg-white border border-[#E4E4E7] text-[#18181B] cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] font-mono text-[#71717A] w-10 text-center">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.25, Number((z + 0.1).toFixed(2))))}
            className="p-1.5 rounded-lg bg-white border border-[#E4E4E7] text-[#18181B] cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="p-1.5 rounded-lg bg-white border border-[#E4E4E7] text-[#18181B] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {aiReason && (
        <div className="px-3.5 py-2 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46] flex items-center gap-2 font-medium">
          <Sparkles className="w-4 h-4 shrink-0" />
          <span>{aiReason}</span>
        </div>
      )}

      {/* Stage / Screen Indicator */}
      <div className="flex flex-col items-center">
        <div className="w-4/5 max-w-lg h-2 rounded-t-full bg-[#18181B]" />
        <div className="w-full max-w-xl py-2 text-center rounded-b-xl bg-[#FAF9F6] border-x border-b border-[#E4E4E7]">
          <span className="text-[11px] font-mono uppercase tracking-[0.22em] text-[#18181B] font-semibold">
            {seatMap.stageLabel || 'MAIN STAGE'}
          </span>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-4 text-[11px] sm:text-xs text-[#71717A] py-1">
        <span className="flex items-center gap-1.5">
          <span className="w-4 h-4 rounded bg-[#FFFBEB] border border-[#FCD34D]" /> VIP / Platinum
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-4 h-4 rounded bg-[#ECFDF5] border border-[#6EE7B7]" /> Prime / Gold
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-4 h-4 rounded bg-[#FAF9F6] border border-[#D4D4D8]" /> Balcony / Silver
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-4 h-4 rounded bg-[#065F46] border border-[#065F46]" /> Selected
        </span>
        {ownedCount > 0 && (
          <span className="flex items-center gap-1.5">
            <span className="w-4 h-4 rounded bg-[#D1FAE5] border border-[#065F46] inline-flex items-center justify-center">
              <Check className="w-2.5 h-2.5 text-[#065F46]" />
            </span>{' '}
            Your Seat
          </span>
        )}
        <span className="flex items-center gap-1.5">
          <span className="w-4 h-4 rounded bg-[#F4F4F5] border border-[#E4E4E7]" /> Booked
        </span>
      </div>

      <p className="sm:hidden text-[11px] text-center font-mono text-[#71717A]">
        Swipe horizontally to browse full rows
      </p>

      <div className="overflow-x-auto pb-2">
        <div className="space-y-5 origin-top transition-transform w-full min-w-[290px]" style={{ transform: `scale(${zoom})` }}>
        {seatMap.sections.map((section) => {
          const style = SECTION_STYLES[section.color] || SECTION_STYLES.cyan;
          const cols = section.seatsPerRow || 10;
          const midAisle = Math.floor(cols / 2);

          return (
            <div key={section._id || section.name} className="p-3.5 sm:p-5 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E4E4E7]">
                <div className="flex items-center gap-2">
                  <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${style.badge}`}>
                    {section.name}
                  </span>
                  <span className="text-xs text-[#71717A]">({section.tierName})</span>
                </div>
                <span className="font-mono text-sm font-bold text-[#18181B]">{formatINR(section.price)} / seat</span>
              </div>

              <div className="space-y-2 overflow-x-auto pb-1">
                {(section.rowLabels || []).map((row) => (
                  <div key={row} className="flex items-center justify-center gap-1.5 min-w-max">
                    <span className="w-6 text-xs font-mono font-bold text-[#71717A] text-right pr-1">{row}</span>
                    {Array.from({ length: cols }, (_, idx) => {
                      const colNum = idx + 1;
                      const seatId = `${row}${colNum}`;
                      const isMySeat = mySeatSet.has(seatId);
                      const isBooked = bookedSet.has(seatId) || isMySeat;
                      const isSelected = selectedSet.has(seatId);
                      const quotaBlocked = !isBooked && !isSelected && selectedSeats.length >= effectiveMax;

                      return (
                        <React.Fragment key={seatId}>
                          {idx === midAisle && <div className="w-4 sm:w-6" />}
                          <button
                            type="button"
                            disabled={isBooked}
                            title={
                              isMySeat
                                ? `${seatId} — Already Owned by You`
                                : isBooked
                                ? `${seatId} — Booked`
                                : quotaBlocked
                                ? `Max ${maxPerUser} seats per user reached`
                                : `${section.name} • Seat ${seatId}`
                            }
                            onClick={() => onToggleSeat({ seatId, sectionName: section.name, tierName: section.tierName, price: section.price })}
                            className={`w-8 h-8 rounded-lg text-[10px] sm:text-[11px] font-mono font-semibold border transition-colors flex items-center justify-center touch-manipulation ${
                              isMySeat
                                ? 'bg-[#D1FAE5] border-[#065F46] text-[#065F46] cursor-not-allowed'
                                : isBooked
                                ? 'bg-[#F4F4F5] border-[#E4E4E7] text-[#A1A1AA] cursor-not-allowed'
                                : isSelected
                                ? 'bg-[#065F46] text-white border-[#065F46] cursor-pointer'
                                : quotaBlocked
                                ? `${style.avail} opacity-45 cursor-pointer`
                                : `${style.avail} cursor-pointer`
                            }`}
                          >
                            {isMySeat ? <Check className="w-3 h-3" /> : isBooked ? <Lock className="w-3 h-3 opacity-60" /> : colNum}
                          </button>
                        </React.Fragment>
                      );
                    })}
                    <span className="w-6 text-xs font-mono font-bold text-[#71717A] text-left pl-1">{row}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
        </div>
      </div>
    </div>
  );
}
