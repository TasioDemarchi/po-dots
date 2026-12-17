export interface Memory {
  id: number;
  label: string;
  value: string;
  updatedAt: number;
  sourceId: number | null;
}

export interface DurationRule {
  id: number;
  title: string;
  minutes: number;
  confirmedAt: number;
  sourceId: number;
}

export interface MemorySettings {
  memories: Memory[];
  rules: DurationRule[];
}

export interface MemoryResult {
  state: 'proposal' | 'saved' | 'discarded' | 'error';
  text: string;
}
