// Reads CSV and Excel files in the browser. The libraries are loaded only when a file is chosen.
export const MAX_BYTES = 10 * 1024 * 1024;
export const MAX_ROWS = 10000;

const toText = (value) => {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  return String(value).trim();
};

const decode = (buffer) => {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer); // Excel's usual CSV export
  }
};

// Returns [{ name, rows }], where every cell is text and `line` is the row number in the file.
export async function readSpreadsheet(file) {
  if (file.size > MAX_BYTES) throw new Error('The file is larger than 10 MB. Split it into smaller files.');
  const extension = file.name.split('.').pop().toLowerCase();
  let sheets;
  if (extension === 'xlsx') {
    const { default: readExcelFile } = await import('read-excel-file/browser');
    try {
      sheets = (await readExcelFile(file)).map(({ sheet, data }) => ({ name: sheet, data }));
    } catch {
      throw new Error('This Excel file cannot be read. It may be damaged or protected with a password.');
    }
  } else if (['csv', 'tsv', 'txt'].includes(extension)) {
    const { default: Papa } = await import('papaparse');
    sheets = [{ name: file.name, data: Papa.parse(decode(await file.arrayBuffer())).data }];
  } else if (['xls', 'xlsm', 'xlsb', 'ods', 'numbers'].includes(extension)) {
    throw new Error(`.${extension} files are not supported. Open the file and save it as .xlsx or .csv.`);
  } else {
    throw new Error('Choose a .csv or .xlsx file.');
  }
  const result = sheets
    .map(({ name, data }) => ({
      name, rows: data.map((cells, i) => ({ line: i + 1, cells: cells.map(toText) })).filter((row) => row.cells.some(Boolean)),
    }))
    .filter((sheet) => sheet.rows.length > 0);
  if (result.length === 0) throw new Error('The file is empty.');
  return result;
}

export async function downloadCsv(filename, columns, rows) {
  const { default: Papa } = await import('papaparse');
  // Text that starts like a formula would otherwise run when the file is opened in Excel.
  const csv = Papa.unparse({ fields: columns, data: rows }, { escapeFormulae: true });
  const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
