import type { CommitmentResult } from './commitments.ts';

export const MAX_MESSAGE = 2000;

export type ProviderError = 'disabled' | 'limit' | 'provider' | 'interrupted';

export interface Turn {
  id: number;
  requestId: string;
  prompt: string;
  answer: string | null;
  status: 'pending' | 'answered' | 'failed';
  error: ProviderError | null;
  createdAt: number;
  answeredAt: number | null;
  commitment?: CommitmentResult;
}

export interface History {
  turns: Turn[];
  hasOlder: boolean;
}
