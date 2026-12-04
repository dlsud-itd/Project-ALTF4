type Poster = { dateLabel: string; link: string; image: string };

const STYLES = `
  @page { size: A4 portrait; margin: 10mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; padding: 16px; background: #eef5f4; font-family: Poppins, 'Segoe UI', Arial, sans-serif; color: #043536; text-align: center; }
  .poster { width: 100%; max-width: 190mm; margin: 0 auto; overflow: hidden; background: #ffffff; border: 1px solid #cfe6e1; border-radius: 8mm; }
  .head { padding: 7mm 8mm 13mm; background: linear-gradient(150deg, #0b7777, #075a5b 55%, #043536); color: #ffffff; }
  .logo { display: block; width: 20mm; height: 20mm; margin: 0 auto 2mm; object-fit: contain; }
  h1 { margin: 0; font-size: 11mm; line-height: 1.15; letter-spacing: -0.01em; }
  .clinic { margin: 2mm 0 0; font-size: 4.4mm; color: #d7eeea; }
  .date { position: relative; display: inline-block; margin: -6mm 0 0; padding: 2.8mm 8mm; background: #ffffff; border: 0.6mm solid #075a5b; border-radius: 999px; font-size: 5mm; font-weight: 700; color: #075a5b; }
  .frame { width: 114mm; max-width: calc(100% - 12mm); margin: 6mm auto 0; padding: 5mm 5mm 4mm; border: 0.5mm solid #075a5b; border-radius: 8mm; }
  .qr { display: block; width: 100%; height: auto; aspect-ratio: 1; image-rendering: pixelated; }
  .scan { margin: 2mm 0 0; font-size: 6mm; font-weight: 700; color: #075a5b; }
  ol { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3mm; margin: 6mm 8mm 0; padding: 0; list-style: none; counter-reset: step; }
  li { display: flex; align-items: center; gap: 2.5mm; padding: 3.5mm 3mm; text-align: left; background: #075a5b; color: #ffffff; border-radius: 5mm; font-size: 3.6mm; line-height: 1.4; counter-increment: step; }
  li::before { content: counter(step); flex: 0 0 auto; display: grid; place-items: center; width: 7.5mm; height: 7.5mm; border-radius: 50%; background: #ffffff; color: #075a5b; font-weight: 700; }
  .note { margin: 5mm 8mm 0; font-size: 4mm; font-weight: 700; }
  .link { margin: 2mm 8mm 6mm; font-size: 2.8mm; word-break: break-all; color: #5f7a7a; }
  @media print { body { padding: 0; background: #ffffff; } }
`;

const STEPS = [
  'Open your phone camera and scan the code.',
  'Fill in your name, mobile number and reason for visit.',
  'Get your queue number and follow it on your phone.',
];

// Fills the print window with the poster, then opens the print dialog once the
// images have loaded. Text is set as text, never as HTML.
export function buildQrPoster(target: Window, poster: Poster): void {
  const doc = target.document;
  doc.title = `Walk-in QR - ${poster.dateLabel}`;

  const add = (
    parent: HTMLElement,
    tag: string,
    text = '',
    className = '',
  ): HTMLElement => {
    const element = doc.createElement(tag);
    element.textContent = text;
    element.className = className;
    parent.appendChild(element);
    return element;
  };

  doc.head.appendChild(doc.createElement('style')).textContent = STYLES;
  const page = add(doc.body, 'main', '', 'poster');

  const head = add(page, 'header', '', 'head');
  const logo = add(head, 'img', '', 'logo') as HTMLImageElement;
  logo.alt = '';
  add(head, 'h1', 'Walk-in Check-in');
  add(head, 'p', 'DLSU-D University Health Services Clinic', 'clinic');

  add(page, 'p', poster.dateLabel, 'date');

  const frame = add(page, 'div', '', 'frame');
  const image = add(frame, 'img', '', 'qr') as HTMLImageElement;
  image.alt = 'Walk-in QR code';
  add(frame, 'p', 'Scan to join the queue', 'scan');

  const steps = add(page, 'ol');
  STEPS.forEach((step) => add(steps, 'li', step));

  add(page, 'p', 'This code works on the date above only.', 'note');
  add(page, 'p', poster.link, 'link');

  // A missing logo must not stop printing, so errors count as finished too.
  let pending = 2;
  const ready = () => {
    pending -= 1;
    if (pending === 0) {
      target.focus();
      target.print();
    }
  };
  logo.onload = ready;
  logo.onerror = () => {
    logo.remove();
    ready();
  };
  image.onload = ready;
  logo.src = `${window.location.origin}/Logo-white.png`;
  image.src = poster.image;
}
