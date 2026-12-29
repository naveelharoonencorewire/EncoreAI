import type { WhisperCategory } from '../intents';
import type { VoiceModelChoice } from './realtime';

export interface SignInRequest {
  username: string;
  password: string;
}

export interface PasswordResetRequest {
  email: string;
}

export interface PasswordResetCompleteRequest {
  token: string;
  newPassword: string;
  confirmPassword: string;
}

export const PASSWORD_RESET_INVALID = 'This reset link is invalid, expired or already used. Please request a new one.';
// Data Whispers' sign-in form refuses anything shorter, and its reset form has no maximum
export const PASSWORD_RESET_MIN_LENGTH = 6;

export const PASSWORD_RESET_SENT = 'If an account exists for that email address, we’ll send you instructions to reset your password.';
export const PASSWORD_RESET_UNAVAILABLE = 'Password reset is unavailable right now. Please try again later or contact support.';

export interface UserEntity {
  id: number;
  name: string;
  accounts: number;
}

export interface SignedInUser {
  // server-controlled; absent on older servers means the client keeps voice off
  voiceEnabled?: boolean;
  // Offline demos retain the browser speech simulator; live servers use GPT Live.
  voiceModel?: VoiceModelChoice;
  displayName: string;
  // the accounts with figures behind them, which is not always how many they are assigned
  accounts: number;
  assigned: number;
  categories: WhisperCategory[];
  entity: UserEntity | null;
  otherEntities: UserEntity[];
  maySwitchEntity: boolean;
}

export interface EntitySwitchRequest {
  entityId: number;
}

export interface SignInResponse {
  token: string;
  // milliseconds since the epoch, so the browser can sign out on its own without waiting for a 401
  expiresAt: number;
  user: SignedInUser;
}

// one message for every failure, since saying which half was wrong tells a stranger which usernames exist
export const SIGN_IN_REFUSED = 'That username and password did not match';

// said only after the password was accepted, so it gives a stranger nothing, and it stops someone resetting a password that was never the problem
export const SIGN_IN_NO_DATA =
  'Your details are right, but none of the accounts you are assigned to have been loaded into Nudge yet. Nothing is wrong with your password.';

export const SIGN_IN_SUPPORT = 'datawhispers_support@idea4industry.com';

// refused the same way whether the domain is not allowed to switch or the person holds nothing there, since neither is the caller's business
export const ENTITY_SWITCH_REFUSED = 'You cannot read that distributor';

export function maySwitchEntities(username: string, domains: readonly string[]): boolean {
  const at = username.lastIndexOf('@');
  if (at < 0) return false;
  const domain = username
    .slice(at + 1)
    .trim()
    .toLowerCase();
  return domain.length > 0 && domains.some((d) => d.trim().toLowerCase() === domain);
}
