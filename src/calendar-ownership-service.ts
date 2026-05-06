import axios from 'axios';
import type { CalendarEventOwnership } from './types';
import { buildRestUrl, getApiToken, getRestApiUrl } from './utils';
import type {
  CalendarChannelEventAssociationRow,
  CalendarChannelRow,
  CalendarEventParticipantRow,
  ConnectedAccountRow,
  TwentyListResponse,
} from './twenty-rest-types';

const authHeaders = () => ({ Authorization: `Bearer ${getApiToken()}` });

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const unwrapCalendarChannel = (
  value: unknown,
): CalendarChannelRow | undefined => {
  if (!isObject(value)) return undefined;
  if ('connectedAccountId' in value) return value as CalendarChannelRow;
  if ('calendarChannel' in value && isObject(value.calendarChannel)) {
    return value.calendarChannel as CalendarChannelRow;
  }
  if ('data' in value) return unwrapCalendarChannel(value.data);
  return undefined;
};

const unwrapConnectedAccount = (
  value: unknown,
): ConnectedAccountRow | undefined => {
  if (!isObject(value)) return undefined;
  if ('accountOwnerId' in value) return value as ConnectedAccountRow;
  if ('connectedAccount' in value && isObject(value.connectedAccount)) {
    return value.connectedAccount as ConnectedAccountRow;
  }
  if ('data' in value) return unwrapConnectedAccount(value.data);
  return undefined;
};

const extractWorkspaceMemberName = (value: unknown): string | null => {
  if (!isObject(value)) return null;

  const directName = value.name;
  if (isObject(directName)) {
    const firstName = typeof directName.firstName === 'string' ? directName.firstName : '';
    const lastName = typeof directName.lastName === 'string' ? directName.lastName : '';
    const fullName = [firstName, lastName].filter(Boolean).join(' ');
    if (fullName) return fullName;
  }

  const nestedMember = value.workspaceMember;
  if (isObject(nestedMember)) {
    return extractWorkspaceMemberName(nestedMember);
  }

  return null;
};

const ownershipCache = new Map<string, CalendarEventOwnership>();
const channelOwnerCache = new Map<string, string>();

const getCalendarChannelId = async (
  calendarEventId: string,
): Promise<string | null> => {
  const assocUrl = buildRestUrl('calendarChannelEventAssociations', {
    filter: { calendarEventId: { eq: calendarEventId } },
    limit: 1,
  });
  const assocResponse = await axios.get<
    TwentyListResponse<'calendarChannelEventAssociations', CalendarChannelEventAssociationRow>
  >(assocUrl, { headers: authHeaders() });
  const associations = assocResponse.data?.data?.calendarChannelEventAssociations ?? [];
  return associations[0]?.calendarChannelId ?? null;
};

const resolveViaChannelChain = async (
  calendarChannelId: string,
): Promise<CalendarEventOwnership | null> => {
  const channelResponse = await axios.get<
    { data?: { calendarChannel?: CalendarChannelRow } | CalendarChannelRow }
  >(`${getRestApiUrl()}/calendarChannels/${calendarChannelId}`, {
    headers: authHeaders(),
  });
  const channelData = unwrapCalendarChannel(channelResponse.data);
  const connectedAccountId = channelData?.connectedAccountId;
  if (!connectedAccountId) return null;

  const accountResponse = await axios.get<
    { data?: { connectedAccount?: ConnectedAccountRow } | ConnectedAccountRow }
  >(`${getRestApiUrl()}/connectedAccounts/${connectedAccountId}`, {
    headers: authHeaders(),
  });
  const accountData = unwrapConnectedAccount(accountResponse.data);
  const workspaceMemberId = accountData?.accountOwnerId;
  return workspaceMemberId ? { workspaceMemberId } : null;
};

const resolveViaChannelSiblings = async (
  calendarChannelId: string,
): Promise<CalendarEventOwnership | null> => {
  const cached = channelOwnerCache.get(calendarChannelId);
  if (cached) return { workspaceMemberId: cached };

  const siblingsUrl = buildRestUrl('calendarChannelEventAssociations', {
    filter: { calendarChannelId: { eq: calendarChannelId } },
    limit: 50,
  });
  const siblingsResponse = await axios.get<
    TwentyListResponse<'calendarChannelEventAssociations', CalendarChannelEventAssociationRow>
  >(siblingsUrl, { headers: authHeaders() });
  const siblings = siblingsResponse.data?.data?.calendarChannelEventAssociations ?? [];

  const tally = new Map<string, { organizer: number; total: number }>();

  for (const sibling of siblings) {
    if (!sibling.calendarEventId) continue;

    const participantsUrl = buildRestUrl('calendarEventParticipants', {
      filter: { calendarEventId: { eq: sibling.calendarEventId } },
      limit: 10,
    });
    const participantsResponse = await axios.get<
      TwentyListResponse<'calendarEventParticipants', CalendarEventParticipantRow>
    >(participantsUrl, { headers: authHeaders() });
    const participants = participantsResponse.data?.data?.calendarEventParticipants ?? [];
    for (const participant of participants) {
      if (!participant.workspaceMemberId) continue;
      const entry = tally.get(participant.workspaceMemberId) ?? {
        organizer: 0,
        total: 0,
      };
      entry.total++;
      if (participant.isOrganizer === true) entry.organizer++;
      tally.set(participant.workspaceMemberId, entry);
    }
  }

  if (tally.size === 0) return null;

  const best = [...tally.entries()].sort((a, b) => {
    const organizerDiff = b[1].organizer - a[1].organizer;
    return organizerDiff !== 0 ? organizerDiff : b[1].total - a[1].total;
  })[0];

  channelOwnerCache.set(calendarChannelId, best[0]);
  return { workspaceMemberId: best[0] };
};

const resolveViaParticipants = async (
  calendarEventId: string,
): Promise<CalendarEventOwnership | null> => {
  const url = buildRestUrl('calendarEventParticipants', {
    filter: { calendarEventId: { eq: calendarEventId } },
    limit: 10,
  });
  const response = await axios.get<
    TwentyListResponse<'calendarEventParticipants', CalendarEventParticipantRow>
  >(url, { headers: authHeaders() });
  const participants = response.data?.data?.calendarEventParticipants ?? [];
  for (const participant of participants) {
    if (participant.workspaceMemberId) {
      return { workspaceMemberId: participant.workspaceMemberId };
    }
  }
  return null;
};

export const resolveCalendarEventOwner = async (
  calendarEventId: string,
): Promise<CalendarEventOwnership> => {
  const cached = ownershipCache.get(calendarEventId);
  if (cached) return cached;

  let result: CalendarEventOwnership = {};
  let calendarChannelId: string | null = null;

  try {
    calendarChannelId = await getCalendarChannelId(calendarEventId);
  } catch {
    // No association found
  }

  if (calendarChannelId) {
    try {
      const primary = await resolveViaChannelChain(calendarChannelId);
      if (primary?.workspaceMemberId) result = primary;
    } catch {
      // Chain broken or unavailable
    }
  }

  if (!result.workspaceMemberId) {
    try {
      const participant = await resolveViaParticipants(calendarEventId);
      if (participant?.workspaceMemberId) result = participant;
    } catch {
      // fall through
    }
  }

  if (!result.workspaceMemberId && calendarChannelId) {
    try {
      const sibling = await resolveViaChannelSiblings(calendarChannelId);
      if (sibling?.workspaceMemberId) result = sibling;
    } catch {
      // fall through
    }
  }

  if (result.workspaceMemberId && !result.workspaceMemberName) {
    try {
      const memberResponse = await axios.get(
        `${getRestApiUrl()}/workspaceMembers/${result.workspaceMemberId}`,
        { headers: authHeaders() },
      );
      const memberBody = memberResponse.data?.data ?? memberResponse.data;
      const fullName = extractWorkspaceMemberName(memberBody);
      if (fullName) result.workspaceMemberName = fullName;
    } catch {
      // Non-fatal
    }
  }

  ownershipCache.set(calendarEventId, result);
  return result;
};
