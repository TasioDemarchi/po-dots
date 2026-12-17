export interface Commitment {
  title: string;
  kind: 'event' | 'task';
  start?: string;
  end?: string;
  date?: string;
  completed?: boolean;
}

export interface CommitmentResult {
  state: 'question' | 'listed' | 'proposal' | 'processing' | 'conflict' | 'confirmed' | 'error' | 'dismissed';
  text: string;
  items?: Commitment[];
  retry?: boolean;
}

export type CommitmentDecision = 'confirm' | 'retry' | 'dismiss';
