import type { Metadata } from 'next';
import OpenRouterCallback from './return';

export const metadata: Metadata = {
  title: 'OpenRouter connection',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default function CallbackPage() {
  return <OpenRouterCallback />;
}
