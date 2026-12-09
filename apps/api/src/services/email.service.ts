import { Resend } from 'resend';
import { logger } from '../logger';
import { config } from '../config';

export interface SendTicketsEmailParams {
  toEmail: string;
  orderId: string;
  eventTitle: string;
  startsAt: Date;
  venueName: string;
  location?: string | null;
  tickets: Array<{
    ticketId: string;
    qrToken?: string;
    seatLabel: string;
    tier: string;
    priceCents: number;
    qrDataUrl?: string | null;
  }>;
  // live QR events: the email must not contain a QR or a ticket code that could be shared
  secureQr?: boolean;
}

// Resend sandbox sender; override with RESEND_FROM_EMAIL once a domain is verified
const DEFAULT_FROM_EMAIL = 'BookMySeat <onboarding@resend.dev>';

// falls back to the first origin in CLIENT_URL when CLIENT_TICKETS_URL isn't set
function ticketsUrl(): string {
  if (config.CLIENT_TICKETS_URL) return config.CLIENT_TICKETS_URL;
  const origin = config.CLIENT_URL.split(',')[0]?.trim().replace(/\/$/, '') || 'http://localhost:3000';
  return `${origin}/my-tickets`;
}

// where the invite email sends people to sign in
function loginUrl(): string {
  const origin = config.CLIENT_URL.split(',')[0]?.trim().replace(/\/$/, '') || 'http://localhost:3000';
  return `${origin}/login`;
}

function otpSender(): string {
  return config.RESEND_FROM_EMAIL || DEFAULT_FROM_EMAIL;
}

function ticketsSender(): string {
  return config.RESEND_TICKETS_FROM_EMAIL || otpSender();
}

const resendApiKey = config.RESEND_API_KEY;
const resend = resendApiKey ? new Resend(resendApiKey) : null;

function escapeHtml(value: unknown): string {
  const entities: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };
  return String(value ?? '').replace(/[&<>"']/g, (character) => entities[character]!);
}

const EMAIL_THEME = {
  bg: '#f3f5f8',
  surface: '#ffffff',
  surfaceSubtle: '#f8fafc',
  sunken: '#e9edf3',
  line: '#dfe4ec',
  lineStrong: '#c9d1dd',
  ink: '#101622',
  ink2: '#3e495c',
  ink3: '#626e82',
  accent: '#2554d6',
  accentSoft: '#e2eafc',
  accentBorder: '#c5d6fa',
  accentMuted: '#87a1e8',
  ok: '#168050',
  okSoft: '#ddf3e7',
  okBorder: '#b7e4cb',
  warn: '#a05a05',
  warnSoft: '#fdf0d6',
  warnBorder: '#f5d89e',
} as const;

const FONT_SANS =
  "'Instrument Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
const FONT_DISPLAY =
  "Manrope, 'Instrument Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif";
const FONT_MONO =
  "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace";

const RESPONSIVE_EMAIL_STYLES = `
  @media only screen and (max-width: 580px) {
    .email-body {
      padding: 12px 8px !important;
    }
    .email-card {
      border-radius: 12px !important;
    }
    .email-header {
      padding: 16px !important;
    }
    .email-content {
      padding: 18px 16px !important;
    }
    .email-title {
      font-size: 21px !important;
    }
    .ticket-col {
      display: block !important;
      width: 100% !important;
      max-width: 100% !important;
    }
    .ticket-qr-col {
      border-left: none !important;
      border-top: 1px dashed ${EMAIL_THEME.lineStrong} !important;
      padding: 14px 16px !important;
    }
    .otp-code {
      font-size: 26px !important;
      letter-spacing: 5px !important;
      padding-left: 5px !important;
    }
    .cta-btn {
      display: block !important;
      width: 100% !important;
      box-sizing: border-box !important;
      text-align: center !important;
    }
    .meta-label {
      width: 74px !important;
    }
  }
`;

function formatEventDateTimeIST(dateInput: Date): string {
  return new Date(dateInput).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

function renderBookMySeatLogo(): string {
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse: collapse; display: inline-table; vertical-align: middle;">
      <tr>
        <td style="padding: 0; vertical-align: middle;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse: collapse;">
            <tr>
              <td align="center" style="padding: 0; line-height: 0; font-size: 0;">
                <div style="width: 12px; height: 8px; background-color: ${EMAIL_THEME.accent}; border-radius: 3px 3px 2px 2px; line-height: 8px; mso-line-height-rule: exactly; font-size: 0; overflow: hidden;">&nbsp;</div>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding: 0; line-height: 0; font-size: 0;">
                <div style="width: 16px; height: 8px; background-color: ${EMAIL_THEME.accentMuted}; border-radius: 3px; line-height: 8px; mso-line-height-rule: exactly; font-size: 0; overflow: hidden;">&nbsp;</div>
              </td>
            </tr>
          </table>
        </td>
        <td style="padding-left: 8px; vertical-align: middle; font-family: ${FONT_DISPLAY}; font-size: 19px; font-weight: 800; line-height: 1; letter-spacing: -0.025em; color: ${EMAIL_THEME.ink}; white-space: nowrap;">
          BookMySeat
        </td>
      </tr>
    </table>
  `;
}

function renderEmailShell(options: {
  pageTitle: string;
  maxWidth?: number;
  badgeText: string;
  badgeStyle: { bg: string; border: string; text: string };
  heading: string;
  subheading?: string;
  bodyHtml: string;
  footerHtml: string;
}): string {
  const { pageTitle, maxWidth = 580, badgeText, badgeStyle, heading, subheading, bodyHtml, footerHtml } = options;

  return `
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>${escapeHtml(pageTitle)}</title>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600;700&family=Manrope:wght@600;700;800&display=swap" />
        <style>${RESPONSIVE_EMAIL_STYLES}</style>
      </head>
      <body style="margin: 0; padding: 0; background-color: ${EMAIL_THEME.bg}; font-family: ${FONT_SANS}; color: ${EMAIL_THEME.ink}; -webkit-text-size-adjust: 100%;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse: collapse; background-color: ${EMAIL_THEME.bg};">
          <tr>
            <td align="center" class="email-body" style="padding: 28px 12px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="email-card" style="max-width: ${maxWidth}px; width: 100%; border-collapse: separate; background-color: ${EMAIL_THEME.surface}; border: 1px solid ${EMAIL_THEME.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(16, 30, 60, 0.06);">
                <tr>
                  <td class="email-header" style="background-color: ${EMAIL_THEME.surface}; padding: 18px 24px; border-bottom: 1px solid ${EMAIL_THEME.line};">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse: collapse;">
                      <tr>
                        <td valign="middle" align="left">
                          ${renderBookMySeatLogo()}
                        </td>
                        <td valign="middle" align="right" style="padding-left: 8px;">
                          <span style="display: inline-block; background-color: ${badgeStyle.bg}; border: 1px solid ${badgeStyle.border}; color: ${badgeStyle.text}; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; padding: 4px 10px; border-radius: 9999px; white-space: nowrap;">
                            ${escapeHtml(badgeText)}
                          </span>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>

                <tr>
                  <td class="email-content" style="padding: 24px;">
                    <h1 class="email-title" style="margin: 0; font-family: ${FONT_DISPLAY}; font-size: 24px; font-weight: 700; letter-spacing: -0.025em; line-height: 1.2; color: ${EMAIL_THEME.ink};">
                      ${escapeHtml(heading)}
                    </h1>
                    ${subheading
      ? `<p style="margin: 6px 0 0 0; font-size: 14px; line-height: 1.5; color: ${EMAIL_THEME.ink2};">${subheading}</p>`
      : ''
    }

                    ${bodyHtml}

                    <div style="margin-top: 24px; padding-top: 16px; border-top: 1px solid ${EMAIL_THEME.line}; text-align: center; font-size: 12px; line-height: 1.55; color: ${EMAIL_THEME.ink3};">
                      ${footerHtml}
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </body>
    </html>
  `;
}

function renderEventSummaryBox(params: {
  eventTitle: string;
  formattedDate: string;
  venueName: string;
  location?: string | null;
}): string {
  const { eventTitle, formattedDate, venueName, location } = params;
  return `
    <div style="background-color: ${EMAIL_THEME.surfaceSubtle}; border: 1px solid ${EMAIL_THEME.line}; border-radius: 10px; padding: 16px; margin-top: 18px;">
      <div style="font-family: ${FONT_DISPLAY}; font-size: 17px; font-weight: 700; color: ${EMAIL_THEME.ink}; letter-spacing: -0.015em; line-height: 1.3; margin-bottom: 10px; word-break: break-word;">
        ${escapeHtml(eventTitle)}
      </div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse: collapse; font-size: 13px; line-height: 1.5;">
        <tr>
          <td class="meta-label" valign="top" style="width: 82px; padding: 2px 8px 2px 0; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: ${EMAIL_THEME.ink3};">
            When
          </td>
          <td valign="top" style="padding: 2px 0; color: ${EMAIL_THEME.ink}; font-weight: 500; word-break: break-word;">
            ${escapeHtml(formattedDate)}
          </td>
        </tr>
        <tr>
          <td class="meta-label" valign="top" style="width: 82px; padding: 2px 8px 2px 0; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: ${EMAIL_THEME.ink3};">
            Venue
          </td>
          <td valign="top" style="padding: 2px 0; color: ${EMAIL_THEME.ink}; font-weight: 600; word-break: break-word;">
            ${escapeHtml(venueName)}
          </td>
        </tr>
        ${location
      ? `
        <tr>
          <td class="meta-label" valign="top" style="width: 82px; padding: 2px 8px 2px 0; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: ${EMAIL_THEME.ink3};">
            Location
          </td>
          <td valign="top" style="padding: 2px 0; color: ${EMAIL_THEME.ink2}; word-break: break-word;">
            ${escapeHtml(location)}
          </td>
        </tr>
        `
      : ''
    }
      </table>
    </div>
  `;
}

export async function sendTicketConfirmationEmail(params: SendTicketsEmailParams) {
  const { toEmail, orderId, eventTitle, startsAt, venueName, location, tickets, secureQr } = params;

  const viewTicketsUrl = ticketsUrl();

  const qrBaseUrl =
    config.QR_CODE_API_URL ||
    'https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=';

  const formattedDate = formatEventDateTimeIST(startsAt);

  const tierColors: Record<string, string> = {
    VIP: '#b07810',
    PREMIUM: '#0e8076',
    STANDARD: '#60708a',
  };

  const ticketsHtml = tickets
    .map((t) => {
      const token = t.qrToken || t.ticketId;
      const tierColor = tierColors[t.tier.toUpperCase()] || tierColors.STANDARD;
      const qrImageUrl = `${qrBaseUrl}${encodeURIComponent(token)}`;
      const formattedPrice = `₹${(t.priceCents / 100).toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;

      // live QR events: no QR image and no ticket code in the email
      if (secureQr) {
        return `
        <div style="background-color: ${EMAIL_THEME.surface}; border: 1px solid ${EMAIL_THEME.line}; border-radius: 10px; margin-bottom: 12px; padding: 16px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse: collapse; margin-bottom: 6px;">
            <tr>
              <td align="left" valign="middle" style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: ${tierColor};">
                ${escapeHtml(t.tier)}
              </td>
              <td align="right" valign="middle" style="font-size: 12px; font-weight: 600; color: ${EMAIL_THEME.ok}; white-space: nowrap;">
                Live QR entry
              </td>
            </tr>
          </table>
          <div style="font-family: ${FONT_DISPLAY}; font-size: 18px; font-weight: 700; color: ${EMAIL_THEME.ink}; line-height: 1.25; margin-bottom: 3px; word-break: break-word;">
            ${escapeHtml(t.seatLabel)}
          </div>
          <div style="font-size: 13px; font-weight: 600; color: ${EMAIL_THEME.ink3};">
            ${formattedPrice}
          </div>
        </div>
      `;
      }

      return `
        <div style="background-color: ${EMAIL_THEME.surface}; border: 1px solid ${EMAIL_THEME.line}; border-radius: 10px; margin-bottom: 12px; overflow: hidden;">
          <div style="font-size: 0; text-align: center;">
            <!--[if mso]>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td width="354" valign="middle">
            <![endif]-->
            <div class="ticket-col" style="display: inline-block; width: 100%; max-width: 354px; vertical-align: middle; box-sizing: border-box; padding: 16px; text-align: left;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse: collapse; margin-bottom: 6px;">
                <tr>
                  <td align="left" valign="middle" style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: ${tierColor};">
                    ${escapeHtml(t.tier)}
                  </td>
                  <td align="right" valign="middle" style="font-size: 12px; font-weight: 600; color: ${EMAIL_THEME.ok}; white-space: nowrap;">
                    Valid Entry
                  </td>
                </tr>
              </table>

              <div style="font-family: ${FONT_DISPLAY}; font-size: 18px; font-weight: 700; color: ${EMAIL_THEME.ink}; line-height: 1.25; margin-bottom: 3px; word-break: break-word;">
                ${escapeHtml(t.seatLabel)}
              </div>

              <div style="font-size: 13px; font-weight: 600; color: ${EMAIL_THEME.ink3}; margin-bottom: 12px;">
                ${formattedPrice}
              </div>

              <div style="background-color: ${EMAIL_THEME.bg}; border: 1px solid ${EMAIL_THEME.line}; border-radius: 8px; padding: 8px 10px;">
                <div style="font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: ${EMAIL_THEME.ink3}; margin-bottom: 2px;">
                  Ticket Code
                </div>
                <div style="font-family: ${FONT_MONO}; font-size: 11px; font-weight: 600; color: ${EMAIL_THEME.accent}; line-height: 1.4; word-break: break-all; overflow-wrap: anywhere;">
                  ${escapeHtml(token)}
                </div>
              </div>
            </div>
            <!--[if mso]>
            </td><td width="168" valign="middle" align="center">
            <![endif]-->
            <div class="ticket-col ticket-qr-col" style="display: inline-block; width: 100%; max-width: 168px; vertical-align: middle; box-sizing: border-box; background-color: ${EMAIL_THEME.surfaceSubtle}; border-left: 1px dashed ${EMAIL_THEME.lineStrong}; padding: 16px 12px; text-align: center;">
              <div style="display: inline-block; background-color: ${EMAIL_THEME.surface}; border: 1px solid ${EMAIL_THEME.line}; border-radius: 8px; padding: 6px;">
                <img
                  src="${qrImageUrl}"
                  width="104"
                  height="104"
                  alt="Ticket QR Code"
                  style="display: block; width: 104px; height: 104px; border: 0; outline: none; border-radius: 4px;"
                />
              </div>
              <div style="font-size: 11px; font-weight: 600; color: ${EMAIL_THEME.ink3}; margin-top: 6px; text-align: center;">
                Scan at door
              </div>
            </div>
            <!--[if mso]>
            </td></tr></table>
            <![endif]-->
          </div>
        </div>
      `;
    })
    .join('');

  const bodyHtml = `
    ${renderEventSummaryBox({ eventTitle, formattedDate, venueName, location })}

    <div style="margin-top: 22px;">
      <div style="margin: 0 0 10px 0; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; color: ${EMAIL_THEME.ink3};">
        Your Tickets (${tickets.length})
      </div>
      ${ticketsHtml}
    </div>

    <div style="margin-top: 16px; background-color: ${EMAIL_THEME.okSoft}; border: 1px solid ${EMAIL_THEME.okBorder}; border-radius: 8px; padding: 12px 14px; font-size: 13px; line-height: 1.5; color: ${EMAIL_THEME.ok};">
      ${secureQr
        ? '<strong>At the door:</strong> Open <em>My tickets</em> on your phone and show the live QR code. It refreshes every few seconds, so a screenshot or printout will not work.'
        : '<strong>At the door:</strong> Show the QR code above on your phone. Staff scan it once at entry—no printout needed.'}
    </div>

    <div style="margin-top: 22px; text-align: center;">
      <a
        href="${escapeHtml(viewTicketsUrl)}"
        class="cta-btn"
        style="display: inline-block; background-color: ${EMAIL_THEME.accent}; color: #ffffff; font-size: 14px; font-weight: 600; text-decoration: none; padding: 11px 24px; border-radius: 8px;"
      >
        View my tickets &rarr;
      </a>
    </div>
  `;

  const html = renderEmailShell({
    pageTitle: `Booking Confirmed - ${eventTitle}`,
    maxWidth: 580,
    badgeText: 'Confirmed',
    badgeStyle: { bg: EMAIL_THEME.okSoft, border: EMAIL_THEME.okBorder, text: EMAIL_THEME.ok },
    heading: "You're booked",
    subheading: `Order #${escapeHtml(orderId.slice(0, 8).toUpperCase())} &middot; Official gate pass`,
    bodyHtml,
    footerHtml: `Need to view or print your passes later? Open <a href="${escapeHtml(viewTicketsUrl)}" style="color: ${EMAIL_THEME.accent}; text-decoration: none; font-weight: 600;">My tickets</a> in BookMySeat.<br />&copy; BookMySeat &middot; Real-time Event Seating &amp; Ticketing`,
  });

  try {
    if (!resend) {
      logger.info(`[Resend Mock] Confirmation email sent to ${toEmail} for order ${orderId}`);
      return;
    }

    const overrideEmail = config.RESEND_OVERRIDE_EMAIL;
    const recipient = overrideEmail || (toEmail.endsWith('@example.com') ? 'delivered@resend.dev' : toEmail);
    const fromEmail = ticketsSender();

    // no attachments so Gmail/clients render the QR inline via URL without download bars
    const result = await resend.emails.send({
      from: fromEmail,
      to: recipient,
      subject: `Your Tickets for ${eventTitle} (Order #${orderId.slice(0, 8).toUpperCase()})`,
      html,
    });

    if (result.error) {
      logger.error(`Resend API Error: ${result.error.message} (code: ${result.error.name})`);
    } else {
      logger.info(`Resend ticket confirmation email sent successfully to ${recipient} (id: ${result.data?.id})`);
    }
  } catch (err) {
    logger.error(err, `Failed to send Resend email to ${toEmail}`);
  }
}

export interface SendOtpEmailParams {
  toEmail: string;
  otp: string;
  purpose: 'signup' | 'reset';
}

export interface SendEmailResult {
  success: boolean;
  error?: string;
  isSandboxRestriction?: boolean;
}

export async function sendOtpEmail(params: SendOtpEmailParams): Promise<SendEmailResult> {
  const { toEmail, otp, purpose } = params;
  const isReset = purpose === 'reset';
  const title = isReset ? 'Reset your password' : 'Verify your email';
  const subtitle = isReset
    ? 'Enter this 6-digit code in BookMySeat to choose a new password.'
    : 'Enter this 6-digit code in BookMySeat to finish creating your account.';
  const subject = isReset
    ? `Password Reset Code: ${otp}`
    : `Your Verification Code: ${otp}`;

  const bodyHtml = `
    <div style="margin: 22px auto 18px auto; max-width: 280px; background-color: ${EMAIL_THEME.surfaceSubtle}; border: 1.5px dashed ${EMAIL_THEME.accent}; border-radius: 12px; padding: 16px 12px; text-align: center;">
      <div style="font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; color: ${EMAIL_THEME.ink3}; margin-bottom: 6px;">
        One-time code
      </div>
      <div class="otp-code" style="font-family: ${FONT_MONO}; font-size: 32px; font-weight: 800; letter-spacing: 6px; padding-left: 6px; color: ${EMAIL_THEME.accent}; line-height: 1.2; white-space: nowrap;">
        ${escapeHtml(otp)}
      </div>
    </div>

    <p style="margin: 0; font-size: 13px; line-height: 1.5; color: ${EMAIL_THEME.ink2}; text-align: center;">
      This code expires in <strong style="color: ${EMAIL_THEME.ink};">10 minutes</strong>.
    </p>
  `;

  const html = renderEmailShell({
    pageTitle: title,
    maxWidth: 500,
    badgeText: 'Verification',
    badgeStyle: { bg: EMAIL_THEME.accentSoft, border: EMAIL_THEME.accentBorder, text: EMAIL_THEME.accent },
    heading: title,
    subheading: escapeHtml(subtitle),
    bodyHtml,
    footerHtml: `If you didn’t request this code, you can safely ignore this email.<br />Never share this code with anyone.<br />&copy; BookMySeat &middot; All rights reserved`,
  });

  // never log OTPs in prod; local dev matches devOtp returned to the UI
  if (config.NODE_ENV !== 'production') {
    logger.info(`[Auth OTP] Verification code for ${toEmail} (${purpose}): ${otp}`);
  }

  if (!resend) {
    logger.info(`[Resend Mock] Resend API key not configured. Email delivery is disabled for ${toEmail}`);
    return { success: config.NODE_ENV !== 'production', error: 'Email delivery is not configured' };
  }

  try {
    const overrideEmail = config.RESEND_OVERRIDE_EMAIL;
    const recipient = overrideEmail || (toEmail.endsWith('@example.com') ? 'delivered@resend.dev' : toEmail);
    const fromEmail = otpSender();

    const result = await resend.emails.send({
      from: fromEmail,
      to: recipient,
      subject,
      html,
    });

    if (result.error) {
      const isSandboxRestriction =
        result.error.name === 'validation_error' &&
        result.error.message.includes('You can only send testing emails to your own email address');

      logger.error(`Resend OTP Error: ${result.error.message} (code: ${result.error.name})`);
      if (isSandboxRestriction) {
        logger.warn(
          `[Resend Notice] Resend sandbox restriction: Test accounts can only send emails to the registered Resend account owner. To send to any recipient, verify your domain at resend.com/domains and set RESEND_FROM_EMAIL.`
        );
      }
      return {
        success: false,
        error: result.error.message,
        isSandboxRestriction,
      };
    }

    logger.info(`Resend OTP email sent successfully to ${recipient} (id: ${result.data?.id})`);
    return { success: true };
  } catch (err: any) {
    logger.error(err, `Failed to send Resend OTP email to ${toEmail}`);
    return { success: false, error: err?.message || 'Failed to send verification email' };
  }
}

export interface SendEventUpdatedEmailParams {
  toEmail: string;
  eventTitle: string;
  startsAt: Date;
  venueName: string;
  location?: string | null;
  changes: string[];
}

export async function sendEventUpdatedEmail(params: SendEventUpdatedEmailParams) {
  const { toEmail, eventTitle, startsAt, venueName, location, changes } = params;
  const viewTicketsUrl = ticketsUrl();
  const formattedDate = formatEventDateTimeIST(startsAt);

  const changesHtml = changes.length
    ? `
      <div style="margin-top: 18px; background-color: ${EMAIL_THEME.warnSoft}; border: 1px solid ${EMAIL_THEME.warnBorder}; border-radius: 8px; padding: 12px 14px; font-size: 13px; line-height: 1.5; color: ${EMAIL_THEME.warn};">
        <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; margin-bottom: 6px;">
          What changed
        </div>
        <ul style="margin: 0; padding-left: 18px;">
          ${changes.map((c) => `<li style="margin: 2px 0; word-break: break-word;">${escapeHtml(c)}</li>`).join('')}
        </ul>
      </div>
    `
    : '';

  const bodyHtml = `
    ${changesHtml}
    ${renderEventSummaryBox({ eventTitle, formattedDate, venueName, location })}

    <div style="margin-top: 22px; text-align: center;">
      <a
        href="${escapeHtml(viewTicketsUrl)}"
        class="cta-btn"
        style="display: inline-block; background-color: ${EMAIL_THEME.accent}; color: #ffffff; font-size: 14px; font-weight: 600; text-decoration: none; padding: 11px 24px; border-radius: 8px;"
      >
        View my tickets &rarr;
      </a>
    </div>
  `;

  const html = renderEmailShell({
    pageTitle: `Event Updated - ${eventTitle}`,
    maxWidth: 540,
    badgeText: 'Event Update',
    badgeStyle: { bg: EMAIL_THEME.warnSoft, border: EMAIL_THEME.warnBorder, text: EMAIL_THEME.warn },
    heading: 'Event details updated',
    subheading: `The organizer updated <strong>${escapeHtml(eventTitle)}</strong>. Your seats and QR passes remain valid.`,
    bodyHtml,
    footerHtml: `Questions about your seats? Review your passes in <a href="${escapeHtml(viewTicketsUrl)}" style="color: ${EMAIL_THEME.accent}; text-decoration: none; font-weight: 600;">My tickets</a>.<br />&copy; BookMySeat &middot; Real-time Event Seating &amp; Ticketing`,
  });

  try {
    if (!resend) {
      logger.info(`[Resend Mock] Event update email sent to ${toEmail} for "${eventTitle}"`);
      return;
    }
    const overrideEmail = config.RESEND_OVERRIDE_EMAIL;
    const recipient = overrideEmail || (toEmail.endsWith('@example.com') ? 'delivered@resend.dev' : toEmail);
    const fromEmail = ticketsSender();
    const result = await resend.emails.send({
      from: fromEmail,
      to: recipient,
      subject: `Update: ${eventTitle} has changed`,
      html,
    });
    if (result.error) {
      logger.error(`Resend API Error: ${result.error.message} (code: ${result.error.name})`);
    }
  } catch (err) {
    logger.error(err, `Failed to send event update email to ${toEmail}`);
  }
}

export interface SendInviteEmailParams {
  toEmail: string;
  role: 'STAFF' | 'ORGANIZER';
  invitedByEmail: string;
}

export async function sendInviteEmail(params: SendInviteEmailParams) {
  const { toEmail, role, invitedByEmail } = params;
  const isStaff = role === 'STAFF';
  const signInUrl = loginUrl();

  const roleText = isStaff
    ? 'scan tickets at the gate'
    : 'create and manage your own events';

  const bodyHtml = `
    <p style="margin: 18px 0 0 0; font-size: 14px; line-height: 1.6; color: ${EMAIL_THEME.ink2};">
      <strong style="color: ${EMAIL_THEME.ink};">${escapeHtml(invitedByEmail)}</strong> invited you to ${roleText} on BookMySeat.
      Sign in with this email address (${escapeHtml(toEmail)}) using Google or your password
      and the access is added to your account. No account yet? Sign up with the same email.
    </p>

    <div style="margin-top: 22px; text-align: center;">
      <a
        href="${escapeHtml(signInUrl)}"
        class="cta-btn"
        style="display: inline-block; background-color: ${EMAIL_THEME.accent}; color: #ffffff; font-size: 14px; font-weight: 600; text-decoration: none; padding: 11px 24px; border-radius: 8px;"
      >
        Sign in to BookMySeat &rarr;
      </a>
    </div>

    <p style="margin: 18px 0 0 0; font-size: 12px; line-height: 1.5; color: ${EMAIL_THEME.ink3}; text-align: center;">
      This invite is valid for 7 days.
    </p>
  `;

  const heading = isStaff ? 'You are invited as gate staff' : 'You are invited as an organizer';
  const html = renderEmailShell({
    pageTitle: heading,
    maxWidth: 500,
    badgeText: 'Invitation',
    badgeStyle: { bg: EMAIL_THEME.accentSoft, border: EMAIL_THEME.accentBorder, text: EMAIL_THEME.accent },
    heading,
    bodyHtml,
    footerHtml: `If you were not expecting this, you can safely ignore this email.<br />&copy; BookMySeat &middot; All rights reserved`,
  });

  try {
    if (!resend) {
      logger.info(`[Resend Mock] ${role} invite email for ${toEmail} (from ${invitedByEmail})`);
      return;
    }
    const overrideEmail = config.RESEND_OVERRIDE_EMAIL;
    const recipient = overrideEmail || (toEmail.endsWith('@example.com') ? 'delivered@resend.dev' : toEmail);
    const result = await resend.emails.send({
      from: otpSender(),
      to: recipient,
      subject: heading + ' - BookMySeat',
      html,
    });
    if (result.error) {
      logger.error(`Resend API Error: ${result.error.message} (code: ${result.error.name})`);
    }
  } catch (err) {
    logger.error(err, `Failed to send invite email to ${toEmail}`);
  }
}

export interface SendTicketTransferEmailParams {
  toEmail: string;
  fromEmail: string;
  eventTitle: string;
  startsAt: Date;
  venueName: string;
  location?: string | null;
  seatLabel: string;
  tier: string;
  hasAccount: boolean;
}

export async function sendTicketTransferEmail(params: SendTicketTransferEmailParams) {
  const { toEmail, fromEmail, eventTitle, startsAt, venueName, location, seatLabel, tier, hasAccount } = params;
  const viewTicketsUrl = hasAccount ? ticketsUrl() : loginUrl();
  const formattedDate = formatEventDateTimeIST(startsAt);

  const bodyHtml = `
    ${renderEventSummaryBox({ eventTitle, formattedDate, venueName, location })}

    <div style="margin-top: 16px; background-color: ${EMAIL_THEME.surface}; border: 1px solid ${EMAIL_THEME.line}; border-radius: 10px; padding: 14px 16px;">
      <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: ${EMAIL_THEME.ink3};">${escapeHtml(tier)}</div>
      <div style="font-family: ${FONT_DISPLAY}; font-size: 18px; font-weight: 700; color: ${EMAIL_THEME.ink}; margin-top: 2px;">${escapeHtml(seatLabel)}</div>
    </div>

    <p style="margin: 16px 0 0 0; font-size: 13px; line-height: 1.6; color: ${EMAIL_THEME.ink2};">
      ${hasAccount
        ? 'The ticket is already in your account. Open <strong>My tickets</strong> to see its QR code.'
        : `You don’t have a BookMySeat account yet. Sign up with this email address (${escapeHtml(toEmail)}) and the ticket will appear in <strong>My tickets</strong>.`}
    </p>

    <div style="margin-top: 22px; text-align: center;">
      <a
        href="${escapeHtml(viewTicketsUrl)}"
        class="cta-btn"
        style="display: inline-block; background-color: ${EMAIL_THEME.accent}; color: #ffffff; font-size: 14px; font-weight: 600; text-decoration: none; padding: 11px 24px; border-radius: 8px;"
      >
        ${hasAccount ? 'View my tickets' : 'Sign up to get your ticket'} &rarr;
      </a>
    </div>
  `;

  const html = renderEmailShell({
    pageTitle: `Ticket for ${eventTitle}`,
    maxWidth: 540,
    badgeText: 'Ticket received',
    badgeStyle: { bg: EMAIL_THEME.okSoft, border: EMAIL_THEME.okBorder, text: EMAIL_THEME.ok },
    heading: 'Someone sent you a ticket',
    subheading: `<strong>${escapeHtml(fromEmail)}</strong> transferred a ticket for <strong>${escapeHtml(eventTitle)}</strong> to you.`,
    bodyHtml,
    footerHtml: `Not expecting this? You can ignore this email.<br />&copy; BookMySeat &middot; Real-time Event Seating &amp; Ticketing`,
  });

  try {
    if (!resend) {
      logger.info(`[Resend Mock] Ticket transfer email for ${toEmail} from ${fromEmail} (${eventTitle})`);
      return;
    }
    const overrideEmail = config.RESEND_OVERRIDE_EMAIL;
    const recipient = overrideEmail || (toEmail.endsWith('@example.com') ? 'delivered@resend.dev' : toEmail);
    const result = await resend.emails.send({
      from: ticketsSender(),
      to: recipient,
      subject: `${fromEmail} sent you a ticket for ${eventTitle}`,
      html,
    });
    if (result.error) {
      logger.error(`Resend API Error: ${result.error.message} (code: ${result.error.name})`);
    }
  } catch (err) {
    logger.error(err, `Failed to send ticket transfer email to ${toEmail}`);
  }
}
