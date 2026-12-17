import type { Metadata, Viewport } from 'next';
import { Space_Grotesk, Inter } from 'next/font/google';
import './merge.css';

// Merge: the carpool pilot demo for the Atlanta Regional Commission (RFP902). Unlisted, never indexed, sample data only.
const display = Space_Grotesk({ subsets: ['latin'], weight: ['500', '600', '700'], variable: '--mg-display' });
const text = Inter({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--mg-text' });

export const metadata: Metadata = {
  title: { absolute: 'Merge · Carpool pilot demo' },
  description: 'A peer-to-peer carpool pilot demo by Genesis Secure Solutions. Sample data.',
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};
export const viewport: Viewport = { themeColor: '#0D1524', width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default function MergeLayout({ children }: { children: React.ReactNode }) {
  return <div className={`mg-root ${display.variable} ${text.variable}`}>{children}</div>;
}
