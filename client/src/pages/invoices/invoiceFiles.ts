import { ApiError } from '../../api.ts';

/** File name from Content-Disposition, preferring the UTF-8 form so Georgian letters survive. */
function fileNameFrom(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8) return decodeURIComponent(utf8[1]!);
  const plain = /filename="([^"]+)"/i.exec(header);
  return plain ? plain[1]! : fallback;
}

/** Downloads a document's PDF, e.g. "/invoices/5". Errors from the server are thrown with their message. */
export async function downloadPdf(documentPath: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`/api${documentPath}/pdf`);
  } catch {
    throw new ApiError('სერვერთან კავშირი ვერ დამყარდა.', 0);
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(body?.error ?? 'PDF ვერ შეიქმნა.', response.status);
  }
  const blob = await response.blob();
  const name = fileNameFrom(response.headers.get('content-disposition'), 'document.pdf');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}

/**
 * Opens the browser's print dialog with only the document page (no menu, no buttons):
 * the A4 document is loaded into a hidden frame and printed from there.
 */
export function printDocument(documentPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    document.querySelector('iframe[data-print-frame]')?.remove();
    const frame = document.createElement('iframe');
    frame.dataset.printFrame = documentPath;
    frame.title = 'დოკუმენტის ბეჭდვა';
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    frame.src = `/api${documentPath}/document`;
    frame.onload = () => {
      const win = frame.contentWindow;
      if (!win || !win.document.querySelector('.page')) {
        reject(new ApiError('დოკუმენტი ვერ ჩაიტვირთა ბეჭდვისთვის.', 0));
        return;
      }
      // Fonts are embedded; wait for them so the printout never uses a fallback font.
      void win.document.fonts.ready.then(() => {
        win.focus();
        win.print();
        resolve();
      });
    };
    frame.onerror = () => reject(new ApiError('დოკუმენტი ვერ ჩაიტვირთა ბეჭდვისთვის.', 0));
    document.body.append(frame);
  });
}

export const downloadInvoicePdf = (invoiceId: number) => downloadPdf(`/invoices/${invoiceId}`);
export const printInvoice = (invoiceId: number) => printDocument(`/invoices/${invoiceId}`);
