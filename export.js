// Zero-dependency CSV and Excel (.xls SpreadsheetML) exporter.
// Opens cleanly in Microsoft Excel, Google Sheets, and LibreOffice Calc.

function safeFileName(str) {
  return String(str || 'trip')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'trip';
}

function csvEscape(val) {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function xmlEscape(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 150);
}

function sortExpensesChronological(expenses) {
  return [...expenses].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
}

function exportTripToCSV(trip, expenses) {
  const ordered = sortExpensesChronological(expenses);
  const headers = [
    'Date',
    'Time',
    'Amount (INR)',
    'Category',
    'Stop / City',
    'Payment Mode',
    'Note',
    'Bill Photo'
  ];

  const rows = ordered.map((e) => [
    e.date || '',
    e.time || '',
    Number(e.amount || 0).toFixed(2),
    e.categoryName || '',
    e.stop || '',
    e.paymentMode || '',
    e.note || '',
    e.hasPhoto ? 'Yes' : 'No'
  ]);

  // Add BOM so Excel opens UTF-8 characters (like ₹) properly
  const csvContent =
    '\uFEFF' +
    [headers, ...rows].map((row) => row.map(csvEscape).join(',')).join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const dateStamp = todayDateStr();
  triggerDownload(blob, `${safeFileName(trip.name)}-${dateStamp}.csv`);
}

function buildExcelRow(cells, isHeader = false) {
  const styleAttr = isHeader ? ' ss:StyleID="hdr"' : '';
  const cellXml = cells
    .map((c) => {
      if (typeof c === 'number' && Number.isFinite(c)) {
        return `<Cell${styleAttr}><Data ss:Type="Number">${c}</Data></Cell>`;
      }
      return `<Cell${styleAttr}><Data ss:Type="String">${xmlEscape(c)}</Data></Cell>`;
    })
    .join('');
  return `<Row>${cellXml}</Row>`;
}

function exportTripToExcel(trip, expenses) {
  const ordered = sortExpensesChronological(expenses);
  const total = ordered.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const uniqueDays = new Set(ordered.map((e) => e.date).filter(Boolean)).size || 1;
  const avgPerDay = ordered.length > 0 ? total / uniqueDays : 0;
  const biggest = ordered.reduce(
    (max, e) => ((Number(e.amount) || 0) > (Number(max?.amount) || 0) ? e : max),
    null
  );
  const budget = Number(trip.budget) || 0;

  // Group helper
  const groupSum = (keyFn) => {
    const map = new Map();
    for (const e of ordered) {
      const k = keyFn(e) || 'Unassigned';
      map.set(k, (map.get(k) || 0) + (Number(e.amount) || 0));
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  };

  const expenseRowsXml = [
    buildExcelRow(
      ['Date', 'Time', 'Amount (INR)', 'Category', 'Stop / City', 'Payment Mode', 'Note', 'Bill Photo'],
      true
    ),
    ...ordered.map((e) =>
      buildExcelRow([
        e.date || '',
        e.time || '',
        Math.round((Number(e.amount) || 0) * 100) / 100,
        e.categoryName || '',
        e.stop || '',
        e.paymentMode || '',
        e.note || '',
        e.hasPhoto ? 'Yes' : 'No'
      ])
    ),
    buildExcelRow(['TOTAL', '', Math.round(total * 100) / 100, '', '', '', '', ''], true)
  ].join('\n');

  const summaryRows = [
    buildExcelRow(['Trip Summary', 'Value'], true),
    buildExcelRow(['Trip Name', trip.name || '']),
    buildExcelRow(['Trip Code', trip.tripCode || '']),
    buildExcelRow(['Start Date', trip.startDate || 'Not set']),
    buildExcelRow(['End Date', trip.endDate || 'Not set']),
    buildExcelRow(['Total Spent (INR)', Math.round(total * 100) / 100]),
    buildExcelRow(['Entries', ordered.length]),
    buildExcelRow(['Active Days', ordered.length ? uniqueDays : 0]),
    buildExcelRow(['Average per Day (INR)', Math.round(avgPerDay * 100) / 100]),
    buildExcelRow([
      'Biggest Expense',
      biggest ? `${biggest.categoryName} (${biggest.note || biggest.date})` : 'None'
    ]),
    buildExcelRow(['Biggest Amount (INR)', biggest ? Number(biggest.amount) : 0])
  ];

  if (budget > 0) {
    summaryRows.push(buildExcelRow(['Budget (INR)', Math.round(budget * 100) / 100]));
    summaryRows.push(buildExcelRow(['Remaining (INR)', Math.round((budget - total) * 100) / 100]));
  }

  summaryRows.push('<Row/>');
  summaryRows.push(buildExcelRow(['By Category', 'Amount (INR)'], true));
  for (const [k, v] of groupSum((e) => e.categoryName)) {
    summaryRows.push(buildExcelRow([k, Math.round(v * 100) / 100]));
  }

  summaryRows.push('<Row/>');
  summaryRows.push(buildExcelRow(['By Stop / City', 'Amount (INR)'], true));
  for (const [k, v] of groupSum((e) => e.stop || 'No stop')) {
    summaryRows.push(buildExcelRow([k, Math.round(v * 100) / 100]));
  }

  summaryRows.push('<Row/>');
  summaryRows.push(buildExcelRow(['By Payment Mode', 'Amount (INR)'], true));
  for (const [k, v] of groupSum((e) => e.paymentMode || 'UPI')) {
    summaryRows.push(buildExcelRow([k, Math.round(v * 100) / 100]));
  }

  const workbookXml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Styles>
    <Style ss:ID="Default" ss:Name="Normal">
      <Font ss:FontName="Calibri" ss:Size="11"/>
    </Style>
    <Style ss:ID="hdr">
      <Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/>
      <Interior ss:Color="#D9F3EF" ss:Pattern="Solid"/>
    </Style>
  </Styles>
  <Worksheet ss:Name="Expenses">
    <Table>
      ${expenseRowsXml}
    </Table>
  </Worksheet>
  <Worksheet ss:Name="Summary">
    <Table>
      ${summaryRows.join('\n      ')}
    </Table>
  </Worksheet>
</Workbook>`;

  const blob = new Blob([workbookXml], {
    type: 'application/vnd.ms-excel;charset=utf-8;'
  });
  const dateStamp = todayDateStr();
  triggerDownload(blob, `${safeFileName(trip.name)}-${dateStamp}.xls`);
}
