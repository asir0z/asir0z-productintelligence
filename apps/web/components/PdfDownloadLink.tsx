interface PdfDownloadLinkProps {
  pdfUrl?: string | null;
  downloadName: string;
  label: string;
  className: string;
  disabledClassName: string;
}

function hasPdfUrl(pdfUrl?: string | null): pdfUrl is string {
  return Boolean(pdfUrl && pdfUrl.trim());
}

/**
 * Same-origin demo/API PDFs use the download attribute (no new tab).
 * Absolute http(s) URLs open in a new tab with noopener.
 */
export function PdfDownloadLink({
  pdfUrl,
  downloadName,
  label,
  className,
  disabledClassName,
}: PdfDownloadLinkProps) {
  if (!hasPdfUrl(pdfUrl)) {
    return (
      <span
        role="button"
        aria-disabled="true"
        className={disabledClassName}
      >
        PDF henüz hazır değil
      </span>
    );
  }

  const isExternal = /^https?:\/\//i.test(pdfUrl);

  if (isExternal) {
    return (
      <a
        href={pdfUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={className}
      >
        {label}
      </a>
    );
  }

  return (
    <a href={pdfUrl} download={downloadName} className={className}>
      {label}
    </a>
  );
}
