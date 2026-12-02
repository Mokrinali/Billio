export interface ReceivedMail {
  from: string;
  to: string[];
  /** The whole message as sent (headers and MIME body). */
  raw: string;
}

export interface FakeSmtp {
  port: number;
  messages: ReceivedMail[];
  close: () => Promise<void>;
}

export function startFakeSmtp(account: { user: string; password: string }): Promise<FakeSmtp>;
export function decodeHeader(value: string): string;
export function header(raw: string, name: string): string;
export function mimeParts(raw: string): { contentType: string; filename: string; body: Buffer }[];
