import React, { createContext, useContext, useState, useCallback, useRef } from 'react';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';

const ToastContext = createContext(null);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const recentFingerprintsRef = useRef(new Map());

  const dismiss = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback((message, type = 'info') => {
    const normalized = String(message || '').trim();
    if (!normalized) return;

    const fingerprint = `${type}::${normalized}`;
    const now = Date.now();
    const lastSeen = recentFingerprintsRef.current.get(fingerprint);
    if (lastSeen && now - lastSeen < 1200) {
      return;
    }
    recentFingerprintsRef.current.set(fingerprint, now);
    setTimeout(() => {
      if (recentFingerprintsRef.current.get(fingerprint) === now) {
        recentFingerprintsRef.current.delete(fingerprint);
      }
    }, 1200);

    const id = `${now}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => {
      if (prev.some((t) => t.type === type && t.message === normalized)) {
        return prev;
      }
      return [...prev, { id, message: normalized, type }];
    });
    setTimeout(() => dismiss(id), 4200);
  }, [dismiss]);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div className="fixed bottom-20 md:bottom-5 left-3 right-3 sm:left-auto sm:right-5 z-[100] flex flex-col gap-2.5 sm:max-w-sm sm:w-full pointer-events-none">
        {toasts.map((t) => {
          const styles = {
            success: 'border-[#A7F3D0] bg-white text-[#065F46]',
            error: 'border-[#FECDD3] bg-white text-[#E11D48]',
            info: 'border-[#E4E4E7] bg-white text-[#18181B]'
          }[t.type] || 'border-[#E4E4E7] bg-white text-[#18181B]';

          const Icon = t.type === 'success' ? CheckCircle2 : t.type === 'error' ? AlertTriangle : Info;

          return (
            <div
              key={t.id}
              className={`pointer-events-auto flex items-start gap-3 px-4 py-3 rounded-2xl border shadow-lg ${styles}`}
            >
              <Icon className="w-5 h-5 shrink-0 mt-0.5" />
              <p className="text-sm font-medium flex-1 leading-snug text-[#18181B]">{t.message}</p>
              <button
                onClick={() => dismiss(t.id)}
                className="text-[#71717A] hover:text-[#18181B] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
