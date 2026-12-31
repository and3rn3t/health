/**
 * React Query hooks wrapping the typed API client.
 *
 * Co-locates query keys with their hooks per project convention.
 * Uses the singleton ApiClient initialised via `initApiClient()`.
 */

import {
  type UseMutationOptions,
  type UseMutationResult,
  useMutation,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';
import {
  type ApiError,
  type DeviceAuthRequest,
  type DeviceAuthResponse,
  type WsUrlResponse,
  getApiClient,
} from '@/lib/api-client';

// ---------------------------------------------------------------------------
// Query keys
// ---------------------------------------------------------------------------

export const apiKeys = {
  wsUrl: ['ws', 'url'] as const,
  healthData: ['health', 'data'] as const,
  gaitConfig: ['config', 'gait'] as const,
  fallRiskConfig: ['config', 'fallRisk'] as const,
  settings: ['user', 'settings'] as const,
} as const;

// Per-hook stale time presets (ms)
export const staleTimes = {
  /** Real-time data: 30s stale tolerance */
  realtime: 30_000,
  /** Dashboard summaries: 5 min (default) */
  dashboard: 5 * 60_000,
  /** Config: rarely changes, 30 min */
  config: 30 * 60_000,
  /** Settings: almost never changes client-side */
  settings: Infinity,
} as const;

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/** GET /api/ws-url */
export function useWsUrl(): UseQueryResult<WsUrlResponse, ApiError> {
  return useQuery({
    queryKey: apiKeys.wsUrl,
    queryFn: () => getApiClient().getWsUrl(),
    staleTime: staleTimes.config,
  });
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

/** POST /api/device/auth */
export function useDeviceAuth(
  options?: UseMutationOptions<DeviceAuthResponse, ApiError, DeviceAuthRequest>
): UseMutationResult<DeviceAuthResponse, ApiError, DeviceAuthRequest> {
  return useMutation({
    mutationFn: (body: DeviceAuthRequest) => getApiClient().deviceAuth(body),
    ...options,
  });
}

/** GET /api/user/export (returns blob) */
export function useExportUserData(
  options?: UseMutationOptions<Response, ApiError, void>
): UseMutationResult<Response, ApiError, void> {
  return useMutation({
    mutationFn: () => getApiClient().exportUserData(),
    ...options,
  });
}
