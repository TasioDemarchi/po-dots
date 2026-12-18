export interface GmailDetails {
  date: string | null;
  hour: string | null;
  minutes: number | null;
}

export interface GmailCapture extends GmailDetails {
  title: string;
  course: string;
  subject: string;
  sender: string;
  authenticated: boolean;
}

export interface GmailRule {
  id: number;
  course: string;
  sender: string;
}

export interface GmailSettings {
  configured: boolean;
  connected: boolean;
  lastSync: number | null;
  error: GmailSyncProblem | null;
  syncing: boolean;
  rules: GmailRule[];
}

export type GmailSyncProblem = 'api_disabled' | 'credentials' | 'permission' | 'rate_limit' | 'unavailable';

export const gmailProblemText: Record<GmailSyncProblem, string> = {
  api_disabled: 'La API de Gmail está deshabilitada. Habilitala en el proyecto de Google Cloud del cliente OAuth y volvé a buscar correos.',
  credentials: 'Google rechazó la autorización de Gmail. Volvé a conectar Gmail desde Ajustes.',
  permission: 'Google denegó la lectura de Gmail. Revisá los permisos de la cuenta y del cliente OAuth.',
  rate_limit: 'Google limitó temporalmente las consultas de Gmail. Volvé a intentar más tarde.',
  unavailable: 'No se pudo completar la consulta de Gmail. Podés volver a intentarlo desde Ajustes.',
};
