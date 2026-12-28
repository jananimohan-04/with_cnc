import { useLayoutEffect } from 'react';
import { segmentOfPage } from '@/config/navigation';

/**
 * Marks <html> with the segment of the open page, so the page, its popups and its buttons take the segment's colour
 * (src/segments.css). Removed when Business Intelligence closes: CRM, Retail Store and AI Attendance keep their own look.
 */
export function useSegmentColour(page: string) {
  const key = segmentOfPage(page)?.key ?? 'management';
  useLayoutEffect(() => {
    document.documentElement.dataset.segment = key;
  }, [key]);
  useLayoutEffect(() => () => { delete document.documentElement.dataset.segment; }, []);
}
