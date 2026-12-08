import type { SupportType } from '@/lib/support';
import { SupportRaiserView } from './SupportRaiserView';
import { SupportReceiverView } from './SupportReceiverView';

export function SupportCenterPage({
  mode = 'raiser',
  defaultType = 'technical',
}: {
  mode?: 'raiser' | 'receiver';
  defaultType?: SupportType;
}) {
  if (mode === 'receiver') {
    return <SupportReceiverView />;
  }
  return <SupportRaiserView defaultType={defaultType} />;
}
