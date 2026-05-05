import { CoreApiClient } from 'twenty-client-sdk/core';

export const getCoreClient = (): CoreApiClient => new CoreApiClient();

export const connectionNodes = <T>(
  edges: Array<{ node?: T | null } | null> | null | undefined,
): T[] =>
  edges?.flatMap((edge) => (edge?.node ? [edge.node] : [])) ?? [];
