(function (root) {
  'use strict';

  const money = value => Number(value || 0).toFixed(2);
  const filename = (report, extension) => `femmevogue-sales-${report.startDate}-to-${report.endDate}.${extension}`;
  const rules = 'Confirmed online and wallet orders in processing, shipped or delivered status, plus delivered COD orders with confirmed payment.';
  const note = 'Amounts are in INR. Net revenue includes shipping. Earlier orders may not include original prices or offer discounts. Top sales are before coupons and shipping.';

  function downloadPDF(report, jsPDF) {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const data = report.data;
    const width = doc.internal.pageSize.getWidth();
    const height = doc.internal.pageSize.getHeight();
    const margin = 14;
    let y = 17;

    function page() { doc.addPage(); y = 17; }
    function line(text, size = 9) {
      doc.setFontSize(size);
      for (const part of doc.splitTextToSize(String(text), width - margin * 2)) {
        if (y > height - 18) page();
        doc.text(part, margin, y);
        y += size >= 14 ? 8 : 5;
      }
    }

    function table(title, columns, rows) {
      y += 5;
      if (y > height - 35) page();
      doc.setFont('helvetica', 'bold'); line(title, 12); doc.setFont('helvetica', 'normal');
      function header() {
        doc.setFillColor(235, 239, 246);
        doc.rect(margin, y - 4, width - 2 * margin, 7, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        columns.forEach(column => doc.text(column.label, column.x, y, column.right ? { align: 'right' } : undefined));
        doc.setFont('helvetica', 'normal');
        y += 7;
      }
      header();
      if (!rows.length) { line('No data for this period.'); return; }
      for (const row of rows) {
        const wrapped = columns.map((column, index) => doc.splitTextToSize(String(row[index]), column.width));
        const rowHeight = Math.max(...wrapped.map(parts => parts.length)) * 4 + 3;
        if (y + rowHeight > height - 16) { page(); header(); }
        columns.forEach((column, index) => doc.text(wrapped[index], column.x, y, column.right ? { align: 'right' } : undefined));
        y += rowHeight;
      }
    }

    doc.setFont('helvetica', 'bold'); line('FemmeVogue | Sales report', 16); doc.setFont('helvetica', 'normal');
    line(`Period: ${report.startDate} to ${report.endDate} (India time) | Grouping: ${report.reportType === 'custom' ? 'daily' : report.reportType}`);
    line(`Orders: ${data.summary.totalOrders}  |  Gross sales: INR ${money(data.summary.totalSales)}  |  Discounts: INR ${money(data.summary.totalDiscount)}  |  Net revenue: INR ${money(data.summary.netRevenue)}`);
    line(rules); line(note);

    const detailColumns = [
      { label: 'Period', x: 14, width: 32 }, { label: 'Orders', x: 65, width: 18, right: true },
      { label: 'Gross', x: 105, width: 36, right: true }, { label: 'Offers', x: 145, width: 36, right: true },
      { label: 'Coupons', x: 185, width: 36, right: true }, { label: 'Shipping', x: 225, width: 36, right: true },
      { label: 'Net', x: 283, width: 52, right: true }
    ];
    table('Sales breakdown (INR)', detailColumns, data.details.map(row => [row.date, row.orders, money(row.grossSales), money(row.discounts), money(row.couponDeductions), money(row.shipping), money(row.netSales)]));
    const rankingColumns = [{ label: 'Name', x: 14, width: 175 }, { label: 'Units', x: 225, width: 35, right: true }, { label: 'Item sales (INR)', x: 283, width: 52, right: true }];
    for (const [title, entries] of [['Top products', data.topProducts], ['Top categories', data.topCategories], ['Top brands', data.topBrands]]) {
      table(title, rankingColumns, entries.map(item => [item.name, item.totalQuantity, money(item.totalSales)]));
    }
    const pageCount = doc.getNumberOfPages();
    for (let index = 1; index <= pageCount; index++) {
      doc.setPage(index); doc.setFontSize(8);
      doc.text(`Page ${index} of ${pageCount}`, width - margin, height - 8, { align: 'right' });
    }
    doc.save(filename(report, 'pdf'));
  }

  function downloadExcel(report, XLSX) {
    const data = report.data;
    const workbook = XLSX.utils.book_new();
    function addSheet(name, rows, widths, moneyColumns, headerRow) {
      const sheet = XLSX.utils.aoa_to_sheet(rows);
      sheet['!cols'] = widths.map(wch => ({ wch }));
      if (headerRow != null && rows.length > headerRow + 1) {
        sheet['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: headerRow, c: 0 }, e: { r: rows.length - 1, c: widths.length - 1 } }) };
      }
      for (let row = (headerRow == null ? 0 : headerRow + 1); row < rows.length; row++) {
        if (name === 'Summary' && (row < 8 || row > 10)) continue;
        for (const column of moneyColumns) {
          const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })];
          if (cell && cell.t === 'n') cell.z = '#,##0.00';
        }
      }
      XLSX.utils.book_append_sheet(workbook, sheet, name);
    }
    const summary = [
      ['FemmeVogue sales report'], ['From', report.startDate], ['To', report.endDate], ['Time zone', 'Asia/Kolkata'],
      ['Grouping', report.reportType === 'custom' ? 'daily' : report.reportType], [], ['Metric', 'Value'], ['Orders', data.summary.totalOrders],
      ['Gross sales (INR)', data.summary.totalSales], ['Total discounts (INR)', data.summary.totalDiscount],
      ['Net revenue including shipping (INR)', data.summary.netRevenue], [], ['Scope', rules], ['Notes', note]
    ];
    addSheet('Summary', summary, [38, 100], [1], null);
    addSheet('Sales breakdown', [
      ['Period', 'Orders', 'Gross sales (INR)', 'Offer discounts (INR)', 'Coupon deductions (INR)', 'Shipping (INR)', 'Net revenue (INR)'],
      ...data.details.map(row => [row.date, row.orders, row.grossSales, row.discounts, row.couponDeductions, row.shipping, row.netSales])
    ], [18, 12, 20, 23, 25, 20, 22], [2, 3, 4, 5, 6], 0);
    for (const [name, entries] of [['Top products', data.topProducts], ['Top categories', data.topCategories], ['Top brands', data.topBrands]]) {
      addSheet(name, [['Name', 'Units', 'Item sales before coupon and shipping (INR)'],
        ...entries.map(item => [item.name, item.totalQuantity, item.totalSales])], [42, 14, 40], [2], 0);
    }
    XLSX.writeFile(workbook, filename(report, 'xlsx'));
  }

  const api = { downloadPDF, downloadExcel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AdminReportExport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
