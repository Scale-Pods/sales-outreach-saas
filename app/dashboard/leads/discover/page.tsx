import { notFound } from 'next/navigation';
import { LeadDiscoverView } from '@/components/lead-gen/LeadDiscoverView';

export const dynamic = 'force-dynamic';

export default function LeadDiscoverPage() {
  if (process.env.NEXT_PUBLIC_ENABLE_LEAD_WATERFALL !== 'true') {
    notFound();
  }

  return <LeadDiscoverView />;
}
