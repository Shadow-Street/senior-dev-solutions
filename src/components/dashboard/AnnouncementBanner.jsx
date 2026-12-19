import { useState, useEffect, useCallback } from "react";
import { X, Megaphone, AlertTriangle, CheckCircle2, Info, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import apiClient from "@/lib/apiClient";
import { useAuth } from "@/components/context/AuthContext";

const STORAGE_KEY = "protocall_dismissed_announcements";

function getLocalDismissed() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

function addLocalDismissed(id) {
  try {
    const set = getLocalDismissed();
    set.add(String(id));
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...set]));
  } catch {
    // ignore storage errors
  }
}

const TYPE_STYLES = {
  warning: {
    bg: "bg-amber-500/10 border-amber-500/30 text-amber-900 dark:text-amber-200",
    Icon: AlertTriangle,
  },
  success: {
    bg: "bg-emerald-500/10 border-emerald-500/30 text-emerald-900 dark:text-emerald-200",
    Icon: CheckCircle2,
  },
  info: {
    bg: "bg-[#6D28D9]/10 border-[#6D28D9]/30 text-ink",
    Icon: Info,
  },
};

export default function AnnouncementBanner() {
  const { isAuthenticated } = useAuth();
  const [announcements, setAnnouncements] = useState([]);
  const [popupItem, setPopupItem] = useState(null);

  const loadAnnouncements = useCallback(async () => {
    try {
      const { data } = await apiClient.get("/announcements/active");
      const localDismissed = getLocalDismissed();
      const list = (Array.isArray(data) ? data : []).filter(
        (a) => !localDismissed.has(String(a.id))
      );
      setAnnouncements(list);
      const highPriority = list.find(
        (a) => Number(a.priority) >= 8 || String(a.priority).toLowerCase() === "high"
      );
      setPopupItem(highPriority || null);
    } catch {
      // Fail quietly so announcements never block dashboard
    }
  }, []);

  useEffect(() => {
    loadAnnouncements();
  }, [loadAnnouncements, isAuthenticated]);

  const handleDismiss = async (id) => {
    addLocalDismissed(id);
    setAnnouncements((prev) => prev.filter((a) => String(a.id) !== String(id)));
    if (popupItem && String(popupItem.id) === String(id)) {
      setPopupItem(null);
    }
    if (isAuthenticated) {
      try {
        await apiClient.post(`/announcements/${id}/dismiss`);
      } catch {
        // Already dismissed locally
      }
    }
  };

  const banners = announcements.filter((a) => !popupItem || String(a.id) !== String(popupItem.id));

  return (
    <>
      {banners.length > 0 && (
        <div className="space-y-2 mb-4">
          {banners.slice(0, 3).map((item) => {
            const style = TYPE_STYLES[item.type] || TYPE_STYLES.info;
            const Icon = style.Icon || Megaphone;
            return (
              <div
                key={item.id}
                className={`flex items-start justify-between gap-3 px-4 py-3 rounded-xl border ${style.bg}`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 mt-0.5 shrink-0 text-[#6D28D9]" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold leading-tight">{item.title}</p>
                    <p className="text-xs opacity-90 mt-0.5 whitespace-pre-line">{item.message}</p>
                    {item.action_url && (
                      <a
                        href={item.action_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#6D28D9] hover:underline mt-1"
                      >
                        {item.action_label || "Learn more"}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDismiss(item.id)}
                  className="p-1 rounded-md hover:bg-black/10 dark:hover:bg-white/10 shrink-0"
                  aria-label="Dismiss announcement"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <Dialog open={Boolean(popupItem)} onOpenChange={(open) => !open && popupItem && handleDismiss(popupItem.id)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <div className="flex items-center gap-2 text-[#6D28D9]">
              <Megaphone className="w-5 h-5" />
              <DialogTitle>{popupItem?.title}</DialogTitle>
            </div>
            <DialogDescription className="pt-2 text-sm text-ink whitespace-pre-line">
              {popupItem?.message}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:justify-end">
            {popupItem?.action_url && (
              <Button asChild variant="outline" size="sm">
                <a href={popupItem.action_url} target="_blank" rel="noopener noreferrer">
                  {popupItem.action_label || "Learn More"}
                  <ExternalLink className="w-3.5 h-3.5 ml-1.5" />
                </a>
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              className="bg-[#6D28D9] hover:bg-[#5B21B6] text-white"
              onClick={() => popupItem && handleDismiss(popupItem.id)}
            >
              Got it
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
