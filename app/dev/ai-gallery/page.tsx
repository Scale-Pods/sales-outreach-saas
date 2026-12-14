import { notFound } from 'next/navigation';
import AiGalleryClient from './AiGalleryClient';

export const dynamic = 'force-dynamic';

export default function DevAiGalleryPage() {
  if (process.env.NODE_ENV === 'production') {
    notFound();
  }

  return <AiGalleryClient />;
}
