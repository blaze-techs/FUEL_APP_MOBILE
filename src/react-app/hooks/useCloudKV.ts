/**
 * useCloudKV — real-time cross-device sync hook for app_kv key/value data.
 *
 * Wraps cloudStorageService with React state. On mount, loads the cloud value.
 * Subscribes to real-time postgres_changes so that when ANY other device writes
 * to the same app_kv row, the state updates INSTANTLY — no polling, no delay.
 *
 * The returned `setData` writes to cloud (which triggers real-time on all
 * other devices subscribed to the same key).
 *
 * Usage:
 *   const { data, setData, loading } = useCloudKV<MyType>("my_key", stationId);
 *
 * On device A: setData({ ... })  → writes to app_kv
 * On device B: data updates instantly via real-time subscription
 */

import { useCallback, useEffect, useRef, useState } from "react";
import cloudStorageService from "@/react-app/lib/cloud-storage-service";

export function useCloudKV<T>(
  key: string,
  stationId: string | undefined,
  initialValue?: T,
): {
  data: T;
  setData: (value: T | ((prev: T) => T)) => void;
  /** Update React state only; caller is responsible for cloud persistence. */
  setLocalData: (value: T) => void;
  loading: boolean;
  reload: () => void;
} {
  const [data, setDataState] = useState<T>(() => {
    const cached = cloudStorageService.getCached<T>(key, stationId);
    return cached ?? (initialValue as T);
  });
  const [loading, setLoading] = useState(true);
  const dataRef = useRef(data);
  dataRef.current = data;

  const edits = useRef(0);

  const load = useCallback(async () => {
    const before = edits.current;
    const cloud = await cloudStorageService.get<T>(key, stationId);
    if (edits.current !== before) {
      // Changed while loading. The save joins both and shows the result.
    } else if (cloud != null) {
      dataRef.current = cloud;
      setDataState(cloud);
    } else if (initialValue !== undefined) {
      setDataState(initialValue as T);
    }
    setLoading(false);
  }, [key, stationId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // Never expose the previous station/key's data while the new authoritative
    // row is loading. This prevents a station switch from briefly normalizing,
    // editing, or displaying another station's schedule records.
    const cached = cloudStorageService.getCached<T>(key, stationId);
    const firstValue = cached ?? initialValue;
    if (firstValue !== undefined) {
      dataRef.current = firstValue as T;
      setDataState(firstValue as T);
    }
    setLoading(true);
    load();

    // Called for a change on another device and on another screen of this one.
    const unsub = cloudStorageService.subscribe<T>(key, stationId, (value) => {
      if (value == null) return;
      dataRef.current = value;
      setDataState(value);
    });

    return unsub;
  }, [key, stationId]); // eslint-disable-line react-hooks/exhaustive-deps

  const setLocalData = useCallback((value: T) => {
    dataRef.current = value;
    setDataState(value);
  }, []);

  const setData = useCallback(
    (value: T | ((prev: T) => T)) => {
      const next =
        typeof value === "function"
          ? (value as (prev: T) => T)(dataRef.current)
          : value;
      edits.current += 1;
      // Two changes in a row must build on each other.
      dataRef.current = next;
      setDataState(next);
      cloudStorageService.set(key, next, stationId).catch(() => {});
    },
    [key, stationId],
  );

  const reload = useCallback(() => {
    load();
  }, [load]);

  return { data, setData, setLocalData, loading, reload };
}
