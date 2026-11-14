import nodemailer, { type Transporter } from 'nodemailer'

let transport: Transporter | undefined

export async function sendMail(m: { to: string; subject: string; text: string }) {
  if (!transport) {
    const url = process.env.SMTP_URL
    if (!url) throw new Error('SMTP_URL is not set (see infra/.env.example).')
    transport = nodemailer.createTransport(url)
  }
  await transport.sendMail({
    from: process.env.MAIL_FROM || 'Horsemoon <no-reply@horsemoon.local>',
    ...m,
  })
}
