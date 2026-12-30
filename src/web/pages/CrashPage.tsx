import { useTitle } from '../lib/use-title.ts';

export function CrashPage() {
  useTitle('Something went wrong');
  return (
    <main className="crash">
      <h1>Something went wrong</h1>
      <p>Reloading usually fixes it.</p>
      <button type="button" className="button" onClick={() => location.reload()}>
        Reload
      </button>
    </main>
  );
}
