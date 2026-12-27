import { useCallback, useState } from "react";

import { SORT_LABELS, type SortOrder } from "./itemFilter";

const KEY = "myvault.sort";

function saved(): SortOrder {
  const value = localStorage.getItem(KEY);
  return value !== null && value in SORT_LABELS ? (value as SortOrder) : "updated";
}

/** How the list is sorted, remembered on this device. */
export function useSortOrder(): [SortOrder, (order: SortOrder) => void] {
  const [order, setOrder] = useState(saved);
  const change = useCallback((next: SortOrder) => {
    localStorage.setItem(KEY, next);
    setOrder(next);
  }, []);
  return [order, change];
}
