import { useCallback, useEffect, useMemo, useState } from 'react';

import { getModThumbnails } from './useTauri';
import type { ModThumbnail, ModThumbnailRequest } from '../types';

export function useModThumbnails(requests: ModThumbnailRequest[]): {
  thumbnails: Record<string, ModThumbnail>;
  refresh: () => void;
} {
  const signature = useMemo(() => JSON.stringify(requests), [requests]);
  const [thumbnails, setThumbnails] = useState<Record<string, ModThumbnail>>({});
  const [generation, setGeneration] = useState(0);
  const refresh = useCallback(() => setGeneration((n) => n + 1), []);

  useEffect(() => {
    const wanted = JSON.parse(signature) as ModThumbnailRequest[];
    if (wanted.length === 0) return;
    let live = true;
    getModThumbnails(wanted)
      .then((next) => {
        if (live) setThumbnails(next);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [signature, generation]);

  return { thumbnails, refresh };
}
