import { Wordmark } from '@/components/Wordmark';
import '@/app/creative-studio/creative-studio.css';

export function NoStudio() {
  return (
    <div className="cs cs-center">
      <Wordmark size={30} />
      <h1 className="cs-nohead">Your Creative Studio isn’t open yet.</h1>
      <p className="cs-soft">When Genovus shares a production with you, it appears here. Questions? Reply to your producer.</p>
      <a className="cs-btn ghost" href="/go">Go to my Genovus home</a>
    </div>
  );
}
