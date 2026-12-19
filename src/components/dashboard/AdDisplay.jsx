import { useState, useEffect, useRef } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ExternalLink } from 'lucide-react';
import { useAdsEnabled } from '@/components/hooks/useAdsEnabled';
import apiClient from '@/lib/apiClient';

const FALLBACK_SPONSORED = {
  id: null,
  title: 'Invest Smart with Zero Brokerage',
  description: 'Open your demat account today and start trading with zero commission.',
  creative_url: 'https://images.unsplash.com/photo-1611974789855-9c2a0a7236a3?w=400&h=300&fit=crop',
  cta_link: '/Subscription',
};

export default function AdDisplay({ placement = 'dashboard', userContext = null, className = '' }) {
  const adsEnabled = useAdsEnabled();
  const [ad, setAd] = useState(null);
  const trackedRef = useRef(null);

  useEffect(() => {
    if (!adsEnabled) {
      setAd(null);
      return undefined;
    }
    let cancelled = false;
    (async () => {
      try {
        const { data } = await apiClient.get('/ads/campaigns/active', {
          params: { placement },
        });
        if (cancelled) return;
        const list = Array.isArray(data) ? data : [];
        if (list.length === 0) {
          setAd(null);
          return;
        }
        const idx = Math.floor(Math.random() * list.length);
        setAd(list[idx]);
      } catch {
        if (!cancelled) setAd(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [adsEnabled, placement, userContext]);

  useEffect(() => {
    if (!adsEnabled || !ad?.id || trackedRef.current === ad.id) return;
    trackedRef.current = ad.id;
    apiClient.post(`/ads/campaigns/${ad.id}/track`, { event: 'impression' }).catch(() => {});
  }, [adsEnabled, ad]);

  if (!adsEnabled) return null;

  const activeAd = ad || FALLBACK_SPONSORED;
  const title = activeAd.title || activeAd.name || 'Sponsored';
  const imageUrl = activeAd.creative_url || (Array.isArray(activeAd.creative_urls) ? activeAd.creative_urls[0] : '');
  const ctaLink = activeAd.cta_link || '#';

  const handleAdClick = () => {
    if (activeAd.id) {
      apiClient.post(`/ads/campaigns/${activeAd.id}/track`, { event: 'click' }).catch(() => {});
    }
    if (ctaLink && ctaLink !== '#') {
      window.open(ctaLink, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <Card className={`overflow-hidden border border-border bg-card shadow-sm hover:shadow-md transition-shadow duration-300 ${className}`}>
      <CardContent className="p-0">
        {imageUrl && (
          <div className="relative">
            <img
              src={imageUrl}
              alt={title}
              className="w-full h-44 object-cover"
            />
            <div className="absolute top-2 left-2">
              <span className="bg-black/70 text-white text-[10px] uppercase tracking-wider px-2 py-0.5 rounded">
                Sponsored
              </span>
            </div>
          </div>
        )}

        <div className="p-4">
          {!imageUrl && (
            <span className="inline-block bg-muted text-muted-foreground text-[10px] uppercase tracking-wider px-2 py-0.5 rounded mb-2">
              Sponsored
            </span>
          )}
          <h3 className="font-semibold text-base mb-1.5 line-clamp-2 text-foreground">
            {title}
          </h3>
          {activeAd.description && (
            <p className="text-subtle text-xs mb-3 line-clamp-3">
              {activeAd.description}
            </p>
          )}

          <Button
            onClick={handleAdClick}
            className="w-full bg-[#6D28D9] hover:bg-[#5B21B6] text-white"
            size="sm"
          >
            <ExternalLink className="w-3.5 h-3.5 mr-1.5" />
            Learn More
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
