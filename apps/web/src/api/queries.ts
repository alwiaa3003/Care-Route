import { keepPreviousData, QueryClient, useQuery } from "@tanstack/react-query";
import { api, ApiError, type Combo, type FacilityListQuery } from "./client";

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 5 * 60_000,
        refetchOnWindowFocus: false,
        // Do not hammer the server on client errors (validation, rate limits).
        retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
      },
    },
  });
}

const LONG = 60 * 60_000;

export const useMeta = () => useQuery({ queryKey: ["meta"], queryFn: ({ signal }) => api.meta(signal), staleTime: LONG });

export const useStates = () =>
  useQuery({ queryKey: ["states"], queryFn: ({ signal }) => api.states(signal), staleTime: LONG });

export const useDistrictBoundaries = () =>
  useQuery({ queryKey: ["boundaries", "districts"], queryFn: ({ signal }) => api.districtBoundaries(signal), staleTime: LONG });

export const useFacility = (id: string | undefined) =>
  useQuery({
    queryKey: ["facility", id],
    queryFn: ({ signal }) => api.facility(id!, signal),
    enabled: Boolean(id),
  });

export const useFacilities = (q: FacilityListQuery, enabled = true) =>
  useQuery({
    queryKey: ["facilities", q],
    queryFn: ({ signal }) => api.facilities(q, signal),
    enabled,
    placeholderData: keepPreviousData,
  });

export const usePlaces = (q: string) =>
  useQuery({
    queryKey: ["places", q],
    queryFn: ({ signal }) => api.places(q, signal),
    enabled: q.trim().length >= 2,
    staleTime: LONG,
  });

export const useInsightsSummary = (state?: number) =>
  useQuery({
    queryKey: ["insights", "summary", state ?? null],
    queryFn: ({ signal }) => api.insightsSummary({ state }, signal),
    placeholderData: keepPreviousData,
  });

export const useNational = (combo?: Partial<Combo>) =>
  useQuery({
    queryKey: ["insights", "national", combo ?? null],
    queryFn: ({ signal }) => api.national(combo ?? {}, signal),
    placeholderData: keepPreviousData,
  });

export const useStateAccess = (combo: Combo) =>
  useQuery({
    queryKey: ["insights", "states", combo],
    queryFn: ({ signal }) => api.stateAccess(combo, signal),
    placeholderData: keepPreviousData,
  });

export const useDistrictAccess = (combo: Combo) =>
  useQuery({
    queryKey: ["insights", "districts", combo],
    queryFn: ({ signal }) => api.districtAccess(combo, signal),
    placeholderData: keepPreviousData,
  });

export const useClusters = (combo: Combo) =>
  useQuery({
    queryKey: ["insights", "clusters", combo],
    queryFn: ({ signal }) => api.clusters(combo, signal),
    placeholderData: keepPreviousData,
  });

export const useCoverage = () =>
  useQuery({ queryKey: ["insights", "coverage"], queryFn: ({ signal }) => api.coverage(signal), staleTime: LONG });
