const DEFAULT_WEB_URL = 'https://project-altf4.vercel.app';

// Public page where a walk-in patient can reopen their ticket.
export function buildTicketUrl(trackingToken: string): string {
  const base = process.env.PUBLIC_WEB_URL?.trim() || DEFAULT_WEB_URL;
  return `${base.replace(/\/+$/, '')}/ticket/${trackingToken}`;
}
