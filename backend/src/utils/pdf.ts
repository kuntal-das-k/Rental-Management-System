import { pipeline } from 'node:stream/promises';
import PDFDocument from 'pdfkit';
import fs from 'fs';
import path from 'path';

export interface InvoicePDFData {
  invoiceNumber: string;
  issuedAt: Date;
  customerName: string;
  customerEmail: string;
  companyName: string;
  gstNo: string;
  items: {
    name: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }[];
  deposit: number;
  totalAmount: number;
  pickupDate: Date;
  returnDate: Date;
  status: string;
}

export async function generateInvoicePDF(data: InvoicePDFData): Promise<string> {
  const uploadsDir = path.join(process.cwd(), 'uploads', 'invoices');
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }

  const filename = `${data.invoiceNumber.replace(/\//g, '_')}.pdf`;
  const filePath = path.join(uploadsDir, filename);

  const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: data.invoiceNumber } });
  const ink = '#12283A';
  const muted = '#506678';
  const teal = '#006F64';
  const money = (value: number) => value.toLocaleString('en-IN', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
  const date = (value: Date) => value.toLocaleDateString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
  });
  const days = Math.max(1, Math.ceil((data.returnDate.getTime() - data.pickupDate.getTime()) / 86400000));

  function text(value: string, x: number, y: number, width: number, size = 10,
                color = ink, bold = false, right = false) {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color);
    if (right && doc.widthOfString(value) > width) {
      doc.fontSize(size * width / doc.widthOfString(value));
    }
    doc.text(value, x, y, { width, align: right ? 'right' : 'left', lineGap: 2 });
    return doc.y;
  }

  let page = 0;
  function header() {
    if (page++) doc.addPage();
    doc.rect(0, 0, 596, 6).fill(teal);
    text('TwinSix', 42, 38, 104, 25, ink, true);
    text('RENTALS', 43, 69, 140, 10, teal, true);
    text('Rental invoice', 260, 38, 293, 22, ink, true, true);
    text(data.invoiceNumber, 260, 68, 293, 11, muted, false, true);
    doc.rect(42, 787, 511, 1).fill('#DCE5E9');
    text('TwinSix Rentals   /   ' + data.invoiceNumber, 42, 800, 390, 9, muted);
    text('Page ' + page, 460, 800, 93, 9, muted, false, true);
  }

  function party(x: number, label: string, name: string, detail: string) {
    text(label, x, 166, 244, 9, teal, true);
    const bottom = text(name, x, 185, 244, 12, ink, true);
    return text(detail, x, bottom + 3, 244, 10, muted);
  }

  function table(y: number) {
    doc.roundedRect(42, y, 511, 30, 4).fill(ink);
    text('RENTAL ITEM', 54, y + 10, 211, 9, 'white', true);
    text('QTY', 269, y + 10, 36, 9, 'white', true, true);
    text('DAILY RATE', 313, y + 10, 100, 9, 'white', true, true);
    text('AMOUNT (INR)', 421, y + 10, 120, 9, 'white', true, true);
    return y + 30;
  }

  header();
  doc.roundedRect(42, 99, 511, 47, 5).fill('#EFF6F6');
  const fields = [
    ['ISSUED', date(data.issuedAt)], ['PICKUP', date(data.pickupDate)],
    ['RETURN DUE', date(data.returnDate)], ['DURATION', days + (days === 1 ? ' day' : ' days')],
  ];
  fields.forEach(([label, value], index) => {
    const x = 54 + index * 128;
    text(label, x, 108, 116, 8, muted, true);
    text(value, x, 122, 116, 11, ink, true);
  });
  const vendor = party(42, 'RENTED FROM', data.companyName, 'GSTIN  ' + (data.gstNo || 'Unavailable'));
  const customer = party(309, 'BILLED TO', data.customerName, data.customerEmail);
  let y = table(Math.max(vendor, customer) + 26);

  for (const item of data.items) {
    const height = doc.font('Helvetica').fontSize(10).heightOfString(item.name, { width: 211, lineGap: 2 }) + 22;
    if (y + height > 767) {
      header();
      y = table(106);
    }
    text(item.name, 54, y + 11, 211);
    text(String(item.quantity), 269, y + 11, 36, 10, ink, false, true);
    text(money(item.unitPrice), 313, y + 11, 100, 10, muted, false, true);
    text(money(item.lineTotal), 421, y + 11, 120, 10, ink, true, true);
    y += height;
    doc.rect(42, y, 511, 0.7).fill('#DCE5E9');
  }

  if (y + 152 > 767) {
    header();
    y = 96;
  }
  y += 22;
  const subtotal = data.items.reduce((sum, item) => sum + item.lineTotal, 0);
  const discount = subtotal + data.deposit - data.totalAmount;
  const totals: [string, number][] = [['Rental subtotal', subtotal]];
  if (discount > 0.005) totals.push(['Discount', -discount]);
  totals.push(['Refundable deposit', data.deposit]);
  text('INVOICE STATUS', 42, y, 200, 9, muted, true);
  text(data.status.toUpperCase(), 42, y + 16, 200, 11, teal, true);
  if (data.deposit > 0) {
    text('The deposit is settled after return inspection. Late or damage fees may apply.', 42, y + 43, 196, 10, muted);
  }
  for (const [label, amount] of totals) {
    text(label, 282, y, 136, 10, muted);
    text(money(amount), 421, y, 120, 10, ink, false, true);
    y += 23;
  }
  doc.roundedRect(270, y, 283, 40, 5).fill(teal);
  text('Total (INR)', 282, y + 14, 110, 12, 'white', true);
  text(money(data.totalAmount), 395, y + 12, 146, 15, 'white', true, true);

  const output = pipeline(doc, fs.createWriteStream(filePath));
  doc.end();
  await output;
  return '/uploads/invoices/' + filename;
}
