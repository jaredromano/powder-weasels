import { useState } from 'react';

const KEY = 'favorites';

function read(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function useFavorites() {
  const [favorites, setFavorites] = useState(read);

  const toggle = (id: string) => {
    const saved = read();
    const others = saved.filter((other) => other !== id);
    const next = favorites.includes(id) ? others : [...others, id];
    localStorage.setItem(KEY, JSON.stringify(next));
    setFavorites(next);
  };

  return { favorites, toggle };
}
