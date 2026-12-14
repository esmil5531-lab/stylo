/**
 * «طباعة / حفظ PDF» — the browser's own print dialog (on phones: Share → Print → Save as PDF, or
 * «حفظ كـ PDF» on Android). The print stylesheet (`@media print` in styles.css) hides the menu,
 * alerts and buttons, keeps RTL + IBM Plex Sans Arabic and prints tables as tables on A4.
 * The PDF file name comes from the page title, so it is set for the time of the dialog.
 */
export function PrintButton({ fileName, disabled, label = 'طباعة / حفظ PDF' }: { fileName?: string; disabled?: boolean; label?: string }) {
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm no-print"
      disabled={disabled}
      onClick={() => printPage(fileName)}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" style={{ marginInlineEnd: 6, verticalAlign: '-3px' }}>
        <path
          fill="currentColor"
          d="M7 3h10v4H7zM5 8h14a3 3 0 0 1 3 3v6h-4v4H6v-4H2v-6a3 3 0 0 1 3-3zm3 8v3h8v-3zm10-5a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"
        />
      </svg>
      {label}
    </button>
  );
}

export function printPage(fileName?: string) {
  const before = document.title;
  if (fileName) document.title = fileName;
  const restore = () => {
    document.title = before;
    window.removeEventListener('afterprint', restore);
  };
  window.addEventListener('afterprint', restore);
  window.print();
  // Some mobile browsers never fire afterprint.
  window.setTimeout(restore, 60_000);
}

/** Letterhead shown only on paper: logo, title, details and when it was printed (Libya time). */
export function PrintHeader({ title, lines = [] }: { title: string; lines?: string[] }) {
  const printedAt = new Intl.DateTimeFormat('ar-LY-u-nu-latn', {
    timeZone: 'Africa/Tripoli',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date());
  return (
    <div className="print-only print-head">
      <img src={`${import.meta.env.BASE_URL}brand/logo-horizontal.svg`} alt="STYLO" className="print-logo" />
      <div className="print-head-text">
        <div className="print-title">{title}</div>
        {lines.filter(Boolean).map((l) => (
          <div key={l} className="print-line">
            {l}
          </div>
        ))}
        <div className="print-line">طُبع في: {printedAt}</div>
      </div>
    </div>
  );
}
