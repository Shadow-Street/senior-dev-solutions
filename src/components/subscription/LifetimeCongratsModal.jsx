import { useState, useEffect } from "react";
import confetti from "canvas-confetti";
import { Crown, Sparkles } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/context/AuthContext";
import { useSubscription } from "@/components/hooks/useSubscription";
import { isLifetimeSubscription } from "@/lib/subscriptionApi";
import apiClient from "@/lib/apiClient";

export default function LifetimeCongratsModal() {
  const { user, isAuthenticated, refreshUser } = useAuth();
  const { subscription } = useSubscription();
  const [open, setOpen] = useState(false);

  const isLifetime = isLifetimeSubscription(subscription);
  const dismissed = Boolean(user?.lifetime_popup_dismissed);

  useEffect(() => {
    if (isAuthenticated && user && isLifetime && !dismissed) {
      setOpen(true);
      try {
        confetti({
          particleCount: 80,
          spread: 70,
          origin: { y: 0.6 },
        });
      } catch {
        // Ignore confetti errors in headless/test environments
      }
    } else {
      setOpen(false);
    }
  }, [isAuthenticated, user, isLifetime, dismissed]);

  const handleDismiss = async () => {
    setOpen(false);
    try {
      await apiClient.post("/auth/dismiss-lifetime-popup");
      await refreshUser?.();
    } catch {
      // Fail quietly
    }
  };

  if (!open) return null;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) handleDismiss(); }}>
      <DialogContent className="sm:max-w-md border-[#6D28D9]/40">
        <DialogHeader className="items-center text-center">
          <div className="w-14 h-14 rounded-full bg-[#6D28D9]/15 text-[#6D28D9] flex items-center justify-center mb-2">
            <Crown className="w-7 h-7" />
          </div>
          <DialogTitle className="text-xl font-bold text-ink flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-[#6D28D9]" />
            Exclusive Lifetime Access Unlocked!
          </DialogTitle>
          <DialogDescription className="pt-2 text-sm text-ink font-medium leading-relaxed">
            Congratulations! You are one of our exclusive members. You have received lifetime free access to Protocall.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="sm:justify-center pt-2">
          <Button
            type="button"
            className="bg-[#6D28D9] hover:bg-[#5B21B6] text-white px-6"
            onClick={handleDismiss}
          >
            Start Exploring Protocall
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
