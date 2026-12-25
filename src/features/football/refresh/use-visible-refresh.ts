"use client";
import { type RefObject, useEffect } from "react";
import { scheduleVisibleRefresh } from "./visible-refresh";

export const useVisibleRefresh = ({
  activeRequest,
  onRefresh,
  onStart = onRefresh,
  nextAt,
}: {
  activeRequest: RefObject<AbortController | null>;
  onRefresh: () => void | Promise<void>;
  onStart?: () => void | Promise<void>;
  nextAt?: () => number | null;
}) => {
  useEffect(() => {
    const stop = scheduleVisibleRefresh(onRefresh, onStart, nextAt);
    return () => {
      stop();
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [activeRequest, onRefresh, onStart, nextAt]);
};
