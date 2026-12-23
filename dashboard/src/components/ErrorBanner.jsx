export default function ErrorBanner({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="p-3 bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 rounded-lg text-sm flex items-center justify-between gap-3" role="alert">
      <span>{error}</span>
      {onRetry && <button onClick={() => onRetry()} className="underline shrink-0">Retry</button>}
    </div>
  );
}
