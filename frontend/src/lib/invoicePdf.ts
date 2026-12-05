import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Sale, ShopSettings } from '../types';
import { formatDateTime, formatQty } from './api';

export function buildInvoicePdf(sale: Sale, settings: ShopSettings): { doc: jsPDF; filename: string } {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const currency = settings.currency_code === 'INR' ? 'Rs. ' : `${settings.currency_symbol} `;

  const fmt = (n: number) =>
    `${currency}${Number(n || 0).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  doc.text(settings.shop_name || 'Hardware Shop', 14, 18);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  let y = 24;
  if (settings.shop_address) {
    doc.text(settings.shop_address, 14, y);
    y += 5;
  }
  const contactLine = [
    settings.shop_phone ? `Phone: ${settings.shop_phone}` : '',
    settings.gstin ? `GSTIN: ${settings.gstin}` : '',
  ]
    .filter(Boolean)
    .join('  |  ');
  if (contactLine) {
    doc.text(contactLine, 14, y);
    y += 5;
  }

  // Invoice badge on right
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(30, 64, 175);
  doc.text(sale.gst_enabled ? 'TAX INVOICE' : 'BILL / INVOICE', 196, 18, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(30, 41, 59);
  doc.text(`Invoice No: ${sale.invoice_number}`, 196, 25, { align: 'right' });
  doc.text(`Date: ${formatDateTime(sale.sale_date)}`, 196, 30, { align: 'right' });
  doc.text(`Status: ${sale.status.toUpperCase()}`, 196, 35, { align: 'right' });

  doc.setDrawColor(203, 213, 225);
  doc.line(14, Math.max(y + 2, 39), 196, Math.max(y + 2, 39));

  const custY = Math.max(y + 8, 45);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Bill To:', 14, custY);
  doc.setFont('helvetica', 'normal');
  doc.text(sale.customer_name || 'Walk-in Customer', 14, custY + 5);
  if (sale.customer_phone) doc.text(`Phone: ${sale.customer_phone}`, 14, custY + 10);
  if (sale.customer_address) doc.text(sale.customer_address, 14, custY + 15);

  doc.setFont('helvetica', 'bold');
  doc.text('Payment Info:', 130, custY);
  doc.setFont('helvetica', 'normal');
  doc.text(`Method: ${sale.payment_method}`, 130, custY + 5);
  doc.text(`Payment Status: ${sale.payment_status.toUpperCase()}`, 130, custY + 10);

  const items = sale.items || [];
  autoTable(doc, {
    startY: custY + 22,
    head: [['#', 'Product', 'Qty', 'Unit', 'Rate', 'GST', 'Amount']],
    body: items.map((item, idx) => [
      String(idx + 1),
      item.product_name,
      formatQty(item.quantity),
      item.unit_symbol,
      fmt(item.selling_price),
      sale.gst_enabled ? `${item.gst_percent}% (${fmt(item.gst_amount)})` : '-',
      fmt(item.line_total),
    ]),
    styles: { fontSize: 9, cellPadding: 2.5 },
    headStyles: { fillColor: [30, 41, 59], textColor: 255 },
    columnStyles: {
      0: { cellWidth: 10 },
      2: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
    },
  });

  const finalY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 120) + 8;

  const summaryXLabel = 135;
  const summaryXVal = 196;
  doc.setFontSize(9.5);
  doc.text('Subtotal:', summaryXLabel, finalY);
  doc.text(fmt(sale.subtotal), summaryXVal, finalY, { align: 'right' });

  let sy = finalY + 5;
  if (sale.discount_amount > 0) {
    doc.text('Discount:', summaryXLabel, sy);
    doc.text(`-${fmt(sale.discount_amount)}`, summaryXVal, sy, { align: 'right' });
    sy += 5;
  }
  if (sale.gst_enabled && sale.gst_amount > 0) {
    doc.text('Total GST:', summaryXLabel, sy);
    doc.text(fmt(sale.gst_amount), summaryXVal, sy, { align: 'right' });
    sy += 5;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Grand Total:', summaryXLabel, sy + 1);
  doc.text(fmt(sale.grand_total), summaryXVal, sy + 1, { align: 'right' });
  sy += 7;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text('Amount Paid:', summaryXLabel, sy);
  doc.text(fmt(sale.paid_amount), summaryXVal, sy, { align: 'right' });
  sy += 5;

  doc.setFont('helvetica', 'bold');
  doc.text('Balance Due:', summaryXLabel, sy);
  doc.text(fmt(sale.balance_due), summaryXVal, sy, { align: 'right' });

  // Terms & Footer
  const footerY = Math.max(sy + 14, finalY + 28);
  if (settings.terms_and_conditions) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text('Terms & Conditions:', 14, footerY);
    doc.setFont('helvetica', 'normal');
    doc.text(settings.terms_and_conditions, 14, footerY + 4, { maxWidth: 180 });
  }

  if (settings.invoice_footer) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(settings.invoice_footer, 105, footerY + 18, { align: 'center' });
  }

  const filename = `${sale.invoice_number}.pdf`;
  return { doc, filename };
}

export function buildWhatsAppMessage(sale: Sale, settings: ShopSettings): string {
  const sym = settings.currency_symbol || '₹';
  const totalFormatted = `${sym}${Number(sale.grand_total || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  const dueLine =
    sale.balance_due > 0
      ? `\nBalance Due: ${sym}${Number(sale.balance_due).toLocaleString('en-IN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`
      : '';

  return [
    `Hello ${sale.customer_name || 'Customer'},`,
    '',
    `Thank you for shopping with ${settings.shop_name || 'us'}!`,
    '',
    `Your invoice number is ${sale.invoice_number}.`,
    `Total Amount: ${totalFormatted}${dueLine}`,
    '',
    'Please find your bill attached.',
    '',
    'Thank you for your business!',
  ].join('\n');
}

export function normalizeWhatsAppPhone(rawPhone: string, countryCode = '91'): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `${countryCode}${digits}`;
  if (digits.startsWith('0') && digits.length === 11) return `${countryCode}${digits.slice(1)}`;
  return digits;
}

/**
 * Future Official WhatsApp Business Cloud API integration hook:
 * Upload generated PDF blob to media endpoint -> send template/document message via Meta Graph API.
 */
export async function shareInvoiceOnWhatsApp(
  sale: Sale,
  settings: ShopSettings,
  phoneInput: string
): Promise<{ mode: 'native_share' | 'click_to_chat_with_download'; message: string }> {
  const { doc, filename } = buildInvoicePdf(sale, settings);
  const pdfBlob = doc.output('blob');
  const messageText = buildWhatsAppMessage(sale, settings);
  const cleanPhone = normalizeWhatsAppPhone(phoneInput, settings.whatsapp_country_code || '91');

  // 1. Try browser native file sharing (works on mobile Chrome/Safari and some desktop browsers)
  try {
    const file = new File([pdfBlob], filename, { type: 'application/pdf' });
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    ) {
      await navigator.share({
        title: `Invoice ${sale.invoice_number}`,
        text: messageText,
        files: [file],
      });
      return {
        mode: 'native_share',
        message: 'Share sheet opened with the PDF invoice. Complete sending in WhatsApp.',
      };
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Share was cancelled before sending');
    }
    // Fall through to Click-to-Chat + PDF download
  }

  // 2. Fallback: Download PDF + open WhatsApp Click-to-Chat link (never falsely claim PDF was auto-sent)
  doc.save(filename);
  const waUrl = cleanPhone
    ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(messageText)}`
    : `https://wa.me/?text=${encodeURIComponent(messageText)}`;
  window.open(waUrl, '_blank', 'noopener,noreferrer');

  return {
    mode: 'click_to_chat_with_download',
    message: `PDF (${filename}) downloaded and WhatsApp chat opened. Please attach the downloaded PDF in WhatsApp to send.`,
  };
}
