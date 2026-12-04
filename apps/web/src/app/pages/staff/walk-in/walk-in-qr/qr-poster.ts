type Poster = { dateLabel: string; link: string; image: string };

const STYLES = `
  @page { size: A4 portrait; margin: 16mm; }
  body { margin: 0; font-family: Arial, sans-serif; text-align: center; color: #043536; }
  h1 { margin: 24px 0 4px; font-size: 34px; }
  p { margin: 8px 0; font-size: 18px; }
  img { width: 120mm; height: 120mm; margin: 12px auto; display: block; }
  .date { font-size: 22px; font-weight: bold; }
  .link { font-size: 12px; word-break: break-all; color: #475569; }
`;

// Fills the print window with the poster, then opens the print dialog once the
// QR image has loaded. Text is set as text, never as HTML.
export function buildQrPoster(target: Window, poster: Poster): void {
  const doc = target.document;
  doc.title = `Walk-in QR - ${poster.dateLabel}`;

  const add = (tag: string, text: string, className = ''): HTMLElement => {
    const element = doc.createElement(tag);
    element.textContent = text;
    element.className = className;
    doc.body.appendChild(element);
    return element;
  };

  doc.head.appendChild(doc.createElement('style')).textContent = STYLES;
  add('h1', 'Walk-in Check-in');
  add('p', 'DLSU-D University Health Services Clinic');
  add('p', poster.dateLabel, 'date');
  const image = add('img', '') as HTMLImageElement;
  image.alt = 'Walk-in QR code';
  add('p', 'Scan with your phone camera and fill in your details to get a queue number.');
  add('p', 'This code works on the date above only.');
  add('p', poster.link, 'link');

  image.onload = () => {
    target.focus();
    target.print();
  };
  image.src = poster.image;
}
