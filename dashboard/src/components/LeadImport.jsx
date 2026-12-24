import { useRef, useState } from 'react';
import { Upload, Download, X } from 'lucide-react';
import api from '../utils/api';
import { readSpreadsheet, downloadCsv, MAX_ROWS } from '../utils/spreadsheet';

const BATCH = 250;

// [field, label, headings recognised without asking]
const FIELDS = [
  ['company_name', 'Company name', ['company', 'companyname', 'business', 'businessname', 'name', 'organization', 'organisation', 'account', 'accountname', 'firm']],
  ['website', 'Website', ['website', 'websiteurl', 'url', 'web', 'site', 'domain', 'homepage', 'companywebsite']],
  ['email', 'Email', ['email', 'emailaddress', 'mail', 'emailid', 'contactemail', 'businessemail', 'workemail', 'email1']],
  ['contact_name', 'Contact person', ['contact', 'contactname', 'contactperson', 'person', 'fullname', 'owner', 'ownername']],
  ['designation', 'Job title', ['jobtitle', 'title', 'designation', 'position', 'role']],
  ['phone', 'Phone', ['phone', 'phonenumber', 'telephone', 'tel', 'mobile', 'contactnumber']],
  ['industry', 'Industry', ['industry', 'category', 'sector', 'niche', 'type']],
  ['location_city', 'City', ['city', 'town', 'locationcity', 'location']],
  ['location_country', 'Country', ['country', 'locationcountry', 'nation']],
  ['location_full', 'Address', ['address', 'fulladdress', 'street', 'streetaddress', 'locationfull']],
  ['company_size', 'Company size', ['companysize', 'size', 'employees', 'numberofemployees']],
  ['business_type', 'Business type', ['businesstype']],
  ['tags', 'Tags', ['tags', 'labels']],
  ['notes', 'Notes', ['notes', 'note', 'comment', 'comments', 'description']],
];
const TEMPLATE = ['company_name', 'website', 'email', 'contact_name', 'phone', 'industry', 'location_city', 'location_country', 'notes'];
const titleOf = (field) => FIELDS.find(([key]) => key === field)[1];

const guess = (headings) => {
  const keys = headings.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const used = new Set();
  return Object.fromEntries(FIELDS.map(([field, , names]) => {
    const name = names.find((n) => keys.some((key, i) => key === n && !used.has(i)));
    const index = name === undefined ? -1 : keys.findIndex((key, i) => key === name && !used.has(i));
    if (index >= 0) used.add(index);
    return [field, index];
  }));
};

export default function LeadImport({ onClose, onImported }) {
  const input = useRef(null);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [file, setFile] = useState(null); // { name, sheets, sheet, header, map }
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);

  const select = (next) => {
    const first = next.sheets[next.sheet].rows[0].cells;
    setFile({ ...next, map: guess(next.header ? first : []) });
  };

  const open = async (chosen) => {
    if (!chosen) return;
    setError('');
    setResult(null);
    setFile(null);
    setReading(true);
    try {
      select({ name: chosen.name, sheets: await readSpreadsheet(chosen), sheet: 0, header: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setReading(false);
      if (input.current) input.current.value = '';
    }
  };

  const all = file ? file.sheets[file.sheet].rows : [];
  const rows = file?.header ? all.slice(1) : all;
  const width = Math.max(0, ...all.slice(0, 50).map((row) => row.cells.length));
  const columns = Array.from({ length: width }, (_, i) => (file.header && all[0].cells[i]) || `Column ${i + 1}`);
  const mapped = file ? FIELDS.filter(([field]) => file.map[field] >= 0) : [];
  const toLead = (row) => Object.fromEntries([['row', row.line], ...mapped.map(([field]) => [field, row.cells[file.map[field]] || ''])]);
  const ready = file && (file.map.company_name >= 0 || file.map.website >= 0) && rows.length > 0 && rows.length <= MAX_ROWS;

  const start = async () => {
    const total = { created: 0, duplicates: 0, contacts: 0, errors: [], warnings: [], stopped: '' };
    setProgress(0);
    for (let i = 0; i < rows.length; i += BATCH) {
      try {
        const part = await api.post('/leads/import', { rows: rows.slice(i, i + BATCH).map(toLead) });
        for (const key of ['created', 'duplicates', 'contacts']) total[key] += part[key];
        total.errors.push(...part.errors);
        total.warnings.push(...part.warnings);
      } catch (err) {
        total.stopped = `Stopped after ${i} of ${rows.length} rows: ${err.message}. You can import the same file again; rows already saved are skipped.`;
        break;
      }
      setProgress(Math.min(i + BATCH, rows.length));
    }
    setProgress(null);
    setFile(null);
    setResult(total);
    onImported();
  };

  const problems = result ? [...result.errors.map((e) => ({ ...e, kind: 'Not imported' })), ...result.warnings.map((e) => ({ ...e, kind: 'Imported without email' }))] : [];

  return (
    <section className="card p-4 md:p-6 space-y-4" aria-label="Import leads">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-lg font-semibold">Import leads</h3>
          <p className="text-sm text-gray-500">CSV or Excel (.xlsx), up to {MAX_ROWS.toLocaleString()} rows and 10 MB. Companies you already have are skipped.</p>
        </div>
        <button type="button" onClick={onClose} disabled={progress !== null} aria-label="Close import" className="p-1 text-gray-400 hover:text-gray-600 disabled:opacity-50"><X size={20} /></button>
      </div>

      {error && <p role="alert" className="text-sm rounded-lg p-3 bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300">{error}</p>}

      {!file && !result && (
        <>
          <div
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); open(e.dataTransfer.files[0]); }}
            className={`rounded-lg border-2 border-dashed p-8 text-center space-y-3 ${dragging ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/20' : 'border-gray-300 dark:border-gray-600'}`}
          >
            <Upload size={28} className="mx-auto text-gray-400" />
            <p className="text-sm">{reading ? 'Reading the file...' : 'Drop a file here, or'}</p>
            <button type="button" disabled={reading} onClick={() => input.current.click()} className="btn-primary">Choose file</button>
            <input ref={input} type="file" accept=".csv,.tsv,.txt,.xlsx" className="hidden" aria-label="Lead file" onChange={(e) => open(e.target.files[0])} />
          </div>
          <button type="button" onClick={() => downloadCsv('leads-template.csv', TEMPLATE.map(titleOf), [['Example Roofing', 'https://example.com', 'info@example.com', 'Jane Doe', '+1 555 0100', 'Roofing', 'Austin', 'USA', '']])}
            className="text-sm text-primary-600 flex items-center gap-1"><Download size={14} /> Download a template</button>
        </>
      )}

      {file && (
        <>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <span><span className="font-medium">{file.name}</span>, {rows.length.toLocaleString()} rows</span>
            {file.sheets.length > 1 && (
              <label className="flex items-center gap-2">Sheet
                <select className="input-field w-auto" value={file.sheet} onChange={(e) => select({ ...file, sheet: Number(e.target.value) })}>
                  {file.sheets.map((sheet, i) => <option key={i} value={i}>{sheet.name}</option>)}
                </select>
              </label>
            )}
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={file.header} onChange={(e) => select({ ...file, header: e.target.checked })} /> First row has the column names
            </label>
          </div>

          <fieldset>
            <legend className="text-sm font-medium mb-2">Which column holds what?</legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {FIELDS.map(([field, title]) => (
                <label key={field} className="text-xs text-gray-500 space-y-1">
                  <span>{title}</span>
                  <select className="input-field" value={file.map[field]} onChange={(e) => setFile({ ...file, map: { ...file.map, [field]: Number(e.target.value) } })}>
                    <option value={-1}>Not in the file</option>
                    {columns.map((name, i) => <option key={i} value={i}>{name}</option>)}
                  </select>
                </label>
              ))}
            </div>
          </fieldset>

          {mapped.length > 0 && rows.length > 0 && (
            <div className="overflow-x-auto border border-gray-200 dark:border-gray-700 rounded-lg">
              <table className="w-full text-xs">
                <caption className="text-left px-3 py-2 text-gray-500">Preview of the first {Math.min(5, rows.length)} rows</caption>
                <thead className="bg-gray-50 dark:bg-gray-700/50 text-left"><tr>{mapped.map(([field, title]) => <th key={field} className="px-3 py-2 font-medium whitespace-nowrap">{title}</th>)}</tr></thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                  {rows.slice(0, 5).map((row) => (
                    <tr key={row.line}>{mapped.map(([field]) => <td key={field} className="px-3 py-2 max-w-[220px] truncate">{row.cells[file.map[field]] || '-'}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {rows.length > MAX_ROWS && <p role="alert" className="text-sm text-red-600">This file has more than {MAX_ROWS.toLocaleString()} rows. Split it into smaller files.</p>}
          {rows.length === 0 && <p role="alert" className="text-sm text-red-600">There are no rows below the column names.</p>}
          {file.map.company_name < 0 && file.map.website < 0 && <p className="text-sm text-red-600">Choose the column with the company name or the website.</p>}
          {file.map.website < 0 && file.map.company_name >= 0 && <p className="text-sm text-yellow-700 dark:text-yellow-400">Without a website the AI cannot research these companies, so it will not write to them by itself.</p>}

          <div className="flex items-center gap-3">
            <button type="button" className="btn-primary" disabled={!ready || progress !== null} onClick={start}>
              {progress === null ? `Import ${rows.length.toLocaleString()} rows` : 'Importing...'}
            </button>
            <button type="button" className="btn-secondary" disabled={progress !== null} onClick={() => setFile(null)}>Choose another file</button>
            {progress !== null && <><progress className="flex-1 max-w-xs" value={progress} max={rows.length} aria-label="Import progress" /><span className="text-sm text-gray-500">{progress} of {rows.length}</span></>}
          </div>
        </>
      )}

      {result && (
        <div className="space-y-3" role="status">
          {result.stopped && <p role="alert" className="text-sm text-red-600">{result.stopped}</p>}
          <p className="text-sm">
            <strong>{result.created}</strong> new leads, <strong>{result.contacts}</strong> new contacts, <strong>{result.duplicates}</strong> already there, <strong>{result.errors.length}</strong> not imported.
          </p>
          {problems.length > 0 && (
            <>
              <ul className="text-xs text-gray-600 dark:text-gray-300 max-h-40 overflow-y-auto space-y-1">
                {problems.slice(0, 50).map((p, i) => <li key={i}>Row {p.row}{p.company && ` (${p.company})`}: {p.error}</li>)}
              </ul>
              <button type="button" className="text-sm text-primary-600 flex items-center gap-1"
                onClick={() => downloadCsv('import-problems.csv', ['Row', 'Company', 'Result', 'Reason'], problems.map((p) => [p.row, p.company, p.kind, p.error]))}>
                <Download size={14} /> Download all {problems.length} problems
              </button>
            </>
          )}
          <div className="flex gap-3">
            <button type="button" className="btn-primary" onClick={onClose}>Done</button>
            <button type="button" className="btn-secondary" onClick={() => setResult(null)}>Import another file</button>
          </div>
        </div>
      )}
    </section>
  );
}
