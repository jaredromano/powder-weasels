import { EmptyState } from '../components/ui.tsx';
import { useTitle } from '../lib/use-title.ts';

export function NotFoundPage() {
  useTitle('Page not found');
  return <EmptyState title="This page doesn't exist" />;
}
