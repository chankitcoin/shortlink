import { Logger, OnApplicationShutdown } from '@nestjs/common';
import { createTransport, Transporter } from 'nodemailer';
import { MailMessage, MailService } from './mail.service';
import type { SmtpConfig } from './smtp-config';

export interface SmtpOptions {
  /** Wait before the 2nd, 3rd, ... try. Its length sets the number of tries. */
  retryDelaysMs?: number[];
  timeoutMs?: number;
  /** Longest wait for unsent mail when the app stops. */
  shutdownWaitMs?: number;
  maxPending?: number;
  /** Extra trusted CA (tests). Certificates are always checked. */
  ca?: string;
}

const MAX_PARALLEL = 3;

/**
 * Sends over SMTP with TLS only: implicit on port 465, required STARTTLS on any other port.
 *
 * `send` only queues the mail. Waiting for the mail server would make forgot-password slower for
 * an existing account than for an unknown one, and so reveal which emails have an account.
 * The queue is in memory: mail still unsent after `shutdownWaitMs` is lost, and the user asks again.
 *
 * Logs hold the kind of mail and an error code. Never the text (it has the token), the address,
 * or the server's reply (it can repeat both).
 */
export class SmtpMailService extends MailService implements OnApplicationShutdown {
  private readonly logger = new Logger('Mail');
  private readonly transport: Transporter;
  private readonly queue: MailMessage[] = [];
  private readonly running = new Set<Promise<void>>();
  private readonly stop = new AbortController();
  private readonly retryDelaysMs: number[];
  private readonly shutdownWaitMs: number;
  private readonly maxPending: number;

  constructor(
    private readonly config: SmtpConfig,
    options: SmtpOptions = {},
  ) {
    super();
    const timeout = options.timeoutMs ?? 10_000;
    this.retryDelaysMs = options.retryDelaysMs ?? [1_000, 10_000];
    this.shutdownWaitMs = options.shutdownWaitMs ?? 8_000;
    this.maxPending = options.maxPending ?? 1_000;
    const implicitTls = config.port === 465;
    this.transport = createTransport({
      host: config.host,
      port: config.port,
      secure: implicitTls,
      requireTLS: !implicitTls,
      auth: { user: config.user, pass: config.pass },
      tls: { minVersion: 'TLSv1.2', ...(options.ca ? { ca: options.ca } : {}) },
      dnsTimeout: timeout,
      connectionTimeout: timeout,
      greetingTimeout: timeout,
      socketTimeout: timeout,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }

  async send(message: MailMessage): Promise<void> {
    if (this.stop.signal.aborted) throw new Error('the app is stopping');
    if (this.queue.length >= this.maxPending) throw new Error('too many unsent mails');
    this.queue.push(message);
    setImmediate(() => this.fill());
  }

  async onApplicationShutdown(): Promise<void> {
    this.stop.abort(); // ends the waits between tries: each mail gets one last try
    this.fill();
    const drained = (async () => {
      while (this.running.size) await Promise.all(this.running);
    })();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.shutdownWaitMs);
    });
    await Promise.race([drained, timeout]);
    clearTimeout(timer);
    const lost = this.queue.length + this.running.size;
    this.queue.length = 0;
    if (lost) this.logger.error(`${lost} mails not sent before the app stopped`);
    this.transport.close();
  }

  private fill(): void {
    while (this.running.size < MAX_PARALLEL) {
      const message = this.queue.shift();
      if (!message) return;
      const job = this.deliver(message).finally(() => {
        this.running.delete(job);
        this.fill();
      });
      this.running.add(job);
    }
  }

  /** Never rejects. */
  private async deliver(message: MailMessage): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.transport.sendMail({
          from: this.config.from,
          to: { name: '', address: message.to },
          subject: message.subject,
          text: message.text,
        });
        this.logger.log(`[${message.kind}] sent`);
        return;
      } catch (err) {
        const delay = this.retryDelaysMs[attempt - 1];
        const again = delay !== undefined && isTemporary(err) && !this.stop.signal.aborted;
        const text = `[${message.kind}] try ${attempt} failed: ${errorCode(err)}`;
        if (!again) {
          this.logger.error(`${text}, giving up`);
          return;
        }
        this.logger.warn(text);
        await this.pause(delay);
      }
    }
  }

  private pause(ms: number): Promise<void> {
    const { signal } = this.stop;
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener('abort', done);
      if (signal.aborted) done();
    });
  }
}

type SmtpError = { code?: unknown; responseCode?: unknown };

/** A 5xx reply, a wrong password or a TLS problem stays wrong; a 4xx or a network error may pass. */
function isTemporary(err: unknown): boolean {
  const { code, responseCode } = (err ?? {}) as SmtpError;
  if (typeof responseCode === 'number') return responseCode >= 400 && responseCode < 500;
  return ['ECONNECTION', 'ETIMEDOUT', 'EDNS', 'ESOCKET', 'ECONNRESET', 'ECONNREFUSED'].includes(
    String(code),
  );
}

function errorCode(err: unknown): string {
  const { code, responseCode } = (err ?? {}) as SmtpError;
  return [code, responseCode].filter((v) => v !== undefined).join(' ') || 'unknown error';
}
